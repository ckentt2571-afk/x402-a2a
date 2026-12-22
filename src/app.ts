import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { registerExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddleware } from "@x402/express";
import {
  HTTPFacilitatorClient,
  x402ResourceServer,
  type FacilitatorClient,
} from "@x402/core/server";
import express, { type ErrorRequestHandler, type Response } from "express";
import { serviceConfig, sampleData } from "./config.js";
import type { PaymentConfig } from "./payment.js";

type Capability = "sample.lookup" | "sample.paid-lookup";

type Receipt = {
  id: string;
  createdAt: string;
  capability: Capability;
  input: { term: string };
  output: { term: string; result: string };
  digest: string;
};

type ExchangeInput = {
  term: string;
  result: string;
};

class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const receipts = new Map<string, Receipt>();

function digestReceipt(receipt: Omit<Receipt, "digest">): string {
  return createHash("sha256").update(JSON.stringify(receipt)).digest("hex");
}

function sendJson(response: Response, status: number, body: unknown): void {
  response.status(status).json(body);
}

function requireJsonContentType(request: express.Request): void {
  if (request.headers["content-type"]?.split(";", 1)[0]?.trim() !== "application/json") {
    throw new RequestError(415, "unsupported_media_type", "Content-Type must be application/json.");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateExchangeBody(body: unknown, capability: Capability): ExchangeInput {
  if (
    !isRecord(body) ||
    Object.keys(body).some((key) => key !== "capability" && key !== "input") ||
    body.capability !== capability ||
    !isRecord(body.input) ||
    Object.keys(body.input).some((key) => key !== "term")
  ) {
    throw new RequestError(
      400,
      "invalid_request",
      `Expected {"capability":"${capability}","input":{"term":"rail|x402|a2a"}}.`,
    );
  }

  const term = body.input.term;
  if (
    typeof term !== "string" ||
    term.length === 0 ||
    term.trim() !== term ||
    term.length > serviceConfig.limits.termCharacters
  ) {
    throw new RequestError(
      400,
      "invalid_input",
      `input.term must be a non-empty, trimmed string of at most ${serviceConfig.limits.termCharacters} characters.`,
    );
  }

  const result = sampleData[term];
  if (result === undefined) {
    throw new RequestError(422, "unsupported_term", "No sample data is configured for that term.");
  }
  return { term, result };
}

function makeReceipt(capability: Capability, term: string, result: string): Receipt {
  const unsignedReceipt = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    capability,
    input: { term },
    output: { term, result },
  };
  return {
    ...unsignedReceipt,
    digest: digestReceipt(unsignedReceipt),
  };
}

function retainReceipt(receipt: Receipt): void {
  receipts.set(receipt.id, receipt);
  if (receipts.size > serviceConfig.limits.retainedReceipts) {
    const oldestId = receipts.keys().next().value;
    if (oldestId !== undefined) {
      receipts.delete(oldestId);
    }
  }
}

function sendExchange(
  response: Response,
  capability: Capability,
  input: ExchangeInput,
): void {
  const receipt = makeReceipt(capability, input.term, input.result);
  const exchange = { capability, result: input.result, receipt };
  if (Buffer.byteLength(JSON.stringify(exchange)) > serviceConfig.limits.responseBytes) {
    throw new RequestError(
      500,
      "response_limit_exceeded",
      "Configured response exceeds the response byte limit.",
    );
  }
  retainReceipt(receipt);
  sendJson(response, 200, exchange);
}

function allowedMethods(path: string): string[] | undefined {
  if (path === "/healthz" || path === "/capabilities") {
    return ["GET"];
  }
  if (path === "/exchange" || path === "/exchange-paid" || path === "/verify") {
    return ["POST"];
  }
  if (/^\/receipts\/[0-9a-f-]{36}$/.test(path)) {
    return ["GET"];
  }
  return undefined;
}

function createFacilitator(payment: PaymentConfig): HTTPFacilitatorClient {
  if (!payment.facilitatorAuth) {
    return new HTTPFacilitatorClient({ url: payment.facilitatorUrl });
  }

  const headers = { [payment.facilitatorAuth.headerName]: payment.facilitatorAuth.headerValue };
  return new HTTPFacilitatorClient({
    url: payment.facilitatorUrl,
    createAuthHeaders: async () => ({
      verify: headers,
      settle: headers,
      supported: headers,
    }),
  });
}

export function createRailServer(
  payment?: PaymentConfig,
  facilitatorClient?: FacilitatorClient,
): Server {
  const app = express();
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    const requestId = randomUUID();
    const startedAt = performance.now();
    response.locals.requestId = requestId;
    response.setHeader("x-request-id", requestId);
    response.setHeader("cache-control", "no-store");
    response.on("finish", () => {
      console.log(
        JSON.stringify({
          event: "request_complete",
          requestId,
          method: request.method,
          status: response.statusCode,
          durationMs: Math.round(performance.now() - startedAt),
        }),
      );
    });
    next();
  });
  app.use(express.json({ limit: serviceConfig.limits.requestBytes, strict: true }));
  app.use((request, response, next) => {
    const methods = allowedMethods(request.path);
    if (methods !== undefined && !methods.includes(request.method)) {
      response.setHeader("allow", methods.join(", "));
      next(new RequestError(405, "method_not_allowed", "Method is not allowed for this endpoint."));
      return;
    }
    next();
  });

  app.get("/healthz", (_request, response) => {
    sendJson(response, 200, { status: "ok" });
  });

  app.get("/capabilities", (_request, response) => {
    const paidCapability = {
      ...serviceConfig.capabilities["sample.lookup"],
      title: "Paid sample lookup",
      description: "Return the same configured explanation through an x402-protected capability.",
      payment: payment
        ? {
            required: true,
            enabled: true,
            scheme: "exact",
            network: payment.network,
            price: payment.price,
          }
        : {
            required: true,
            enabled: false,
            description: "Set x402 facilitator configuration to enable this capability.",
          },
    };

    sendJson(response, 200, {
      name: serviceConfig.name,
      version: serviceConfig.version,
      protocol: "http-json",
      capabilities: {
        ...serviceConfig.capabilities,
        "sample.paid-lookup": paidCapability,
      },
      limits: serviceConfig.limits,
      endpoints: {
        exchange: { method: "POST", path: "/exchange" },
        paidExchange: { method: "POST", path: "/exchange-paid" },
        receipt: { method: "GET", path: "/receipts/{id}" },
        verify: { method: "POST", path: "/verify" },
      },
    });
  });

  app.post("/exchange", (request, response) => {
    requireJsonContentType(request);
    sendExchange(response, "sample.lookup", validateExchangeBody(request.body, "sample.lookup"));
  });

  if (payment) {
    app.post("/exchange-paid", (request, _response, next) => {
      try {
        requireJsonContentType(request);
        validateExchangeBody(request.body, "sample.paid-lookup");
        next();
      } catch (error) {
        next(error);
      }
    });

    const resourceServer = new x402ResourceServer(
      facilitatorClient ?? createFacilitator(payment),
    );
    registerExactEvmScheme(resourceServer, { networks: [payment.network] });
    app.use(
      paymentMiddleware(
        {
          "POST /exchange-paid": {
            accepts: {
              scheme: "exact",
              network: payment.network,
              price: payment.price,
              payTo: payment.payTo,
            },
            description: "Paid sample lookup",
            mimeType: "application/json",
            serviceName: serviceConfig.name,
          },
        },
        resourceServer,
        undefined,
        undefined,
        true,
      ),
    );
  }

  app.post("/exchange-paid", (request, response) => {
    if (!payment) {
      throw new RequestError(
        503,
        "payment_not_configured",
        "The paid capability is unavailable until x402 facilitator settings are configured.",
      );
    }
    sendExchange(
      response,
      "sample.paid-lookup",
      validateExchangeBody(request.body, "sample.paid-lookup"),
    );
  });

  app.get("/receipts/:id", (request, response, next) => {
    const receiptId = request.params.id;
    if (typeof receiptId !== "string" || !/^[0-9a-f-]{36}$/.test(receiptId)) {
      next(new RequestError(404, "receipt_not_found", "Receipt was not found."));
      return;
    }
    const receipt = receipts.get(receiptId);
    if (receipt === undefined) {
      next(new RequestError(404, "receipt_not_found", "Receipt was not found."));
      return;
    }
    sendJson(response, 200, receipt);
  });

  app.post("/verify", (request, response) => {
    requireJsonContentType(request);
    const body: unknown = request.body;
    if (!isRecord(body) || typeof body.id !== "string" || typeof body.digest !== "string") {
      throw new RequestError(400, "invalid_request", "Expected receipt fields id and digest.");
    }

    const receipt = receipts.get(body.id);
    const valid = receipt !== undefined && receipt.digest === body.digest;
    sendJson(response, 200, { valid, receipt: valid ? receipt : null });
  });

  app.use((request, response) => {
    sendJson(response, 404, {
      error: {
        code: "not_found",
        message: "Endpoint was not found.",
        requestId: response.locals.requestId,
      },
    });
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }

    const requestId = response.locals.requestId ?? randomUUID();
    let status = 500;
    let code = "internal_error";
    let message = "An unexpected server error occurred.";

    if (error instanceof RequestError) {
      status = error.status;
      code = error.code;
      message = error.message;
    } else if (isRecord(error) && error.type === "entity.too.large") {
      status = 413;
      code = "request_too_large";
      message = "Request body exceeds the configured byte limit.";
    } else if (isRecord(error) && error.type === "entity.parse.failed") {
      status = 400;
      code = "invalid_json";
      message = "Request body must contain valid JSON.";
    }

    sendJson(response, status, { error: { code, message, requestId } });
  };
  app.use(errorHandler);

  const server = createServer(app);
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}
