import type { Network } from "@x402/core/types";

export type PaymentConfig = {
  payTo: `0x${string}`;
  network: Network;
  price: `$${string}`;
  facilitatorUrl: string;
  facilitatorAuth?: { headerName: string; headerValue: string };
};

const requiredPaymentVariables = [
  "X402_PAY_TO",
  "X402_NETWORK",
  "X402_FACILITATOR_URL",
] as const;
const allPaymentVariables = [
  ...requiredPaymentVariables,
  "X402_PRICE",
  "X402_FACILITATOR_BEARER_TOKEN",
  "X402_FACILITATOR_AUTH_HEADER",
  "X402_FACILITATOR_AUTH_VALUE",
] as const;

function isEvmAddress(value: string): value is `0x${string}` {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

function isEvmNetwork(value: string): value is Network {
  return /^eip155:[1-9]\d*$/.test(value);
}

function isHeaderValue(value: string): boolean {
  return /^[\t\x20-\x7e]+$/.test(value);
}

export function readPaymentConfig(
  env: NodeJS.ProcessEnv = process.env,
): PaymentConfig | undefined {
  const configured = allPaymentVariables.some((key) => env[key] !== undefined);
  if (!configured) {
    return undefined;
  }

  const missing = requiredPaymentVariables.filter((key) => !env[key]?.trim());
  if (missing.length > 0) {
    throw new Error(`Incomplete x402 configuration; set ${missing.join(", ")}.`);
  }

  const payTo = env.X402_PAY_TO!.trim();
  if (!isEvmAddress(payTo)) {
    throw new Error("X402_PAY_TO must be a valid EVM address.");
  }

  const network = env.X402_NETWORK!.trim();
  if (!isEvmNetwork(network)) {
    throw new Error("X402_NETWORK must be an EVM CAIP-2 network such as eip155:84532.");
  }

  const facilitatorUrl = env.X402_FACILITATOR_URL!.trim();
  let parsedFacilitatorUrl: URL;
  try {
    parsedFacilitatorUrl = new URL(facilitatorUrl);
  } catch {
    throw new Error("X402_FACILITATOR_URL must be a valid HTTP(S) URL.");
  }
  const isLoopback =
    parsedFacilitatorUrl.hostname === "localhost" ||
    parsedFacilitatorUrl.hostname === "127.0.0.1" ||
    parsedFacilitatorUrl.hostname === "[::1]";
  if (
    parsedFacilitatorUrl.protocol !== "https:" &&
    !(parsedFacilitatorUrl.protocol === "http:" && isLoopback)
  ) {
    throw new Error("X402_FACILITATOR_URL must use HTTPS, except for a local loopback facilitator.");
  }
  if (parsedFacilitatorUrl.username || parsedFacilitatorUrl.password) {
    throw new Error("X402_FACILITATOR_URL must not include embedded credentials.");
  }
  if (parsedFacilitatorUrl.search || parsedFacilitatorUrl.hash) {
    throw new Error("X402_FACILITATOR_URL must not include a query string or fragment.");
  }

  const configuredPrice = env.X402_PRICE?.trim() ?? "0.01";
  if (
    !/^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/.test(configuredPrice) ||
    Number(configuredPrice) <= 0
  ) {
    throw new Error("X402_PRICE must be a positive decimal amount.");
  }

  const config: PaymentConfig = {
    payTo,
    network,
    price: `$${configuredPrice}`,
    facilitatorUrl: parsedFacilitatorUrl.toString(),
  };

  const customHeaderName = env.X402_FACILITATOR_AUTH_HEADER?.trim();
  const customHeaderValue = env.X402_FACILITATOR_AUTH_VALUE;
  const bearerToken = env.X402_FACILITATOR_BEARER_TOKEN?.trim();
  const customAuthConfigured =
    env.X402_FACILITATOR_AUTH_HEADER !== undefined ||
    env.X402_FACILITATOR_AUTH_VALUE !== undefined;
  if (customAuthConfigured && (!customHeaderName || !customHeaderValue)) {
    throw new Error(
      "X402_FACILITATOR_AUTH_HEADER and X402_FACILITATOR_AUTH_VALUE must both be non-empty.",
    );
  }
  if (bearerToken !== undefined && bearerToken.length === 0) {
    throw new Error("X402_FACILITATOR_BEARER_TOKEN must not be empty.");
  }
  if (bearerToken !== undefined && customAuthConfigured) {
    throw new Error("Configure either bearer-token or custom facilitator authentication, not both.");
  }
  if (customHeaderName && customHeaderValue) {
    if (
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(customHeaderName) ||
      !isHeaderValue(customHeaderValue)
    ) {
      throw new Error("Facilitator authentication header settings are invalid.");
    }
    config.facilitatorAuth = {
      headerName: customHeaderName,
      headerValue: customHeaderValue,
    };
  } else if (bearerToken) {
    if (!isHeaderValue(bearerToken)) {
      throw new Error("X402_FACILITATOR_BEARER_TOKEN contains invalid characters.");
    }
    config.facilitatorAuth = {
      headerName: "Authorization",
      headerValue: `Bearer ${bearerToken}`,
    };
  }
  return config;
}
