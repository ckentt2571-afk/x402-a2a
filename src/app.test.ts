import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import type { FacilitatorClient } from "@x402/core/server";
import { createRailServer } from "./app.js";
import { readPaymentConfig } from "./payment.js";

const server = createRailServer();
const paymentConfig = {
  payTo: "0x0000000000000000000000000000000000000001",
  network: "eip155:84532",
  price: "$0.01",
  facilitatorUrl: "https://facilitator.example",
} as const;
const testFacilitator: FacilitatorClient = {
  getSupported: async () => ({
    kinds: [
      {
        x402Version: 2,
        scheme: "exact",
        network: paymentConfig.network,
      },
    ],
    extensions: [],
    signers: {},
  }),
  verify: async () => ({ isValid: false, invalidReason: "test_facilitator" }),
  settle: async (_payload, requirements) => ({
    success: false,
    transaction: "",
    network: requirements.network,
  }),
};
const paidServer = createRailServer(paymentConfig, testFacilitator);
let baseUrl: string;
let paidBaseUrl: string;

async function start(serverToStart: Server): Promise<string> {
  await new Promise<void>((resolve) => serverToStart.listen(0, "127.0.0.1", resolve));
  const address = serverToStart.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

async function close(serverToClose: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    serverToClose.close((error) => (error ? reject(error) : resolve()));
  });
}

before(async () => {
  [baseUrl, paidBaseUrl] = await Promise.all([start(server), start(paidServer)]);
});

after(async () => {
  await Promise.all([close(server), close(paidServer)]);
});

describe("rail HTTP interface", () => {
  it("publishes discovery metadata and configured limits", async () => {
    const response = await fetch(`${baseUrl}/capabilities`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.protocol, "http-json");
    assert.equal(body.capabilities["sample.lookup"].payment.required, false);
    assert.equal(body.capabilities["sample.paid-lookup"].payment.enabled, false);
    assert.equal(body.limits.requestBytes, 16_384);
  });

  it("completes an exchange and exposes verifiable evidence", async () => {
    const exchangeResponse = await fetch(`${baseUrl}/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        capability: "sample.lookup",
        input: { term: "x402" },
      }),
    });
    const exchange = await exchangeResponse.json();

    assert.equal(exchangeResponse.status, 200);
    assert.match(exchange.result, /HTTP payment requirements/);

    const receiptResponse = await fetch(`${baseUrl}/receipts/${exchange.receipt.id}`);
    const receipt = await receiptResponse.json();
    assert.equal(receiptResponse.status, 200);
    assert.equal(receipt.digest, exchange.receipt.digest);

    const verifyResponse = await fetch(`${baseUrl}/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: receipt.id, digest: receipt.digest }),
    });
    assert.deepEqual(await verifyResponse.json(), { valid: true, receipt });
  });

  it("rejects unsupported terms and malformed input at the boundary", async () => {
    const unsupported = await fetch(`${baseUrl}/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        capability: "sample.lookup",
        input: { term: "not-configured" },
      }),
    });
    assert.equal(unsupported.status, 422);
    assert.equal((await unsupported.json()).error.code, "unsupported_term");

    const malformed = await fetch(`${baseUrl}/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "sample.lookup", input: { term: " " } }),
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, "invalid_input");
  });

  it("enforces the request body limit", async () => {
    const oversized = await fetch(`${baseUrl}/verify`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "16385",
      },
      body: " ".repeat(16_385),
    });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, "request_too_large");
  });

  it("returns an x402 payment challenge for the configured paid capability", async () => {
    const capabilitiesResponse = await fetch(`${paidBaseUrl}/capabilities`);
    const capabilities = await capabilitiesResponse.json();
    assert.equal(
      capabilities.capabilities["sample.paid-lookup"].payment.enabled,
      true,
    );
    assert.equal(
      capabilities.capabilities["sample.paid-lookup"].payment.price,
      paymentConfig.price,
    );
    assert.equal(JSON.stringify(capabilities).includes(paymentConfig.facilitatorUrl), false);

    const response = await fetch(`${paidBaseUrl}/exchange-paid`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        capability: "sample.paid-lookup",
        input: { term: "x402" },
      }),
    });

    assert.equal(response.status, 402);
    const requiredHeader = response.headers.get("payment-required");
    assert.ok(requiredHeader);
    const challenge = JSON.parse(Buffer.from(requiredHeader, "base64").toString("utf8"));
    assert.equal(challenge.accepts[0].scheme, "exact");
    assert.equal(challenge.accepts[0].network, paymentConfig.network);
    assert.equal(challenge.accepts[0].payTo, paymentConfig.payTo);
  });

  it("fails closed when a paid capability is not configured", async () => {
    const response = await fetch(`${baseUrl}/exchange-paid`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        capability: "sample.paid-lookup",
        input: { term: "x402" },
      }),
    });

    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "payment_not_configured");
  });

  it("distinguishes missing routes and unsupported methods", async () => {
    const missing = await fetch(`${baseUrl}/missing`);
    assert.equal(missing.status, 404);

    const unsupportedMethod = await fetch(`${baseUrl}/capabilities`, { method: "DELETE" });
    assert.equal(unsupportedMethod.status, 405);
    assert.equal(unsupportedMethod.headers.get("allow"), "GET");
  });
});

describe("x402 environment configuration", () => {
  it("leaves payments disabled when no payment settings are provided", () => {
    assert.equal(readPaymentConfig({}), undefined);
  });

  it("rejects incomplete and invalid payment settings", () => {
    assert.throws(
      () => readPaymentConfig({ X402_PAY_TO: paymentConfig.payTo }),
      /Incomplete x402 configuration/,
    );
    assert.throws(
      () =>
        readPaymentConfig({
          X402_PAY_TO: "not-an-address",
          X402_NETWORK: paymentConfig.network,
          X402_FACILITATOR_URL: paymentConfig.facilitatorUrl,
        }),
      /valid EVM address/,
    );
    assert.throws(
      () => readPaymentConfig({ X402_PRICE: "0.05" }),
      /Incomplete x402 configuration/,
    );
    assert.throws(
      () =>
        readPaymentConfig({
          X402_PAY_TO: paymentConfig.payTo,
          X402_NETWORK: paymentConfig.network,
          X402_FACILITATOR_URL: "http://facilitator.example",
        }),
      /must use HTTPS/,
    );
    assert.throws(
      () =>
        readPaymentConfig({
          X402_PAY_TO: paymentConfig.payTo,
          X402_NETWORK: paymentConfig.network,
          X402_FACILITATOR_URL: paymentConfig.facilitatorUrl,
          X402_FACILITATOR_AUTH_HEADER: "X-API-KEY",
        }),
      /must both be non-empty/,
    );
    assert.throws(
        () =>
          readPaymentConfig({
            X402_PAY_TO: paymentConfig.payTo,
            X402_NETWORK: paymentConfig.network,
            X402_FACILITATOR_URL: paymentConfig.facilitatorUrl,
            X402_FACILITATOR_AUTH_HEADER: "X-API-KEY",
            X402_FACILITATOR_AUTH_VALUE: "key\ninjected: value",
          }),
        /authentication header settings are invalid/,
    );
  });

  it("accepts bearer and facilitator-specific authentication settings", () => {
    const config = readPaymentConfig({
      X402_PAY_TO: paymentConfig.payTo,
      X402_NETWORK: paymentConfig.network,
      X402_FACILITATOR_URL: paymentConfig.facilitatorUrl,
      X402_PRICE: "0.05",
      X402_FACILITATOR_BEARER_TOKEN: "local-test-token",
    });

    assert.equal(config?.price, "$0.05");
    assert.equal(config?.facilitatorAuth?.headerName, "Authorization");
    assert.equal(config?.facilitatorAuth?.headerValue, "Bearer local-test-token");

    const customAuth = readPaymentConfig({
      X402_PAY_TO: paymentConfig.payTo,
      X402_NETWORK: paymentConfig.network,
      X402_FACILITATOR_URL: paymentConfig.facilitatorUrl,
      X402_FACILITATOR_AUTH_HEADER: "X-PAYAI-API-KEY",
      X402_FACILITATOR_AUTH_VALUE: "local-test-token",
    });
    assert.equal(customAuth?.facilitatorAuth?.headerName, "X-PAYAI-API-KEY");
    assert.equal(customAuth?.facilitatorAuth?.headerValue, "local-test-token");
  });
});
