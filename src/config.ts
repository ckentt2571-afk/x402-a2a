export const sampleData: Readonly<Record<string, string>> = {
  a2a: "Agent-to-agent communication over an explicit machine-readable contract.",
  rail: "An independently operated interface for bounded, observable exchanges.",
  x402: "HTTP payment requirements for exchanges that choose to require payment.",
};

export const serviceConfig = {
  name: "x402rail-a2a example",
  version: "0.1.0",
  limits: {
    requestBytes: 16_384,
    termCharacters: 100,
    responseBytes: 4_096,
    retainedReceipts: 1_000,
  },
  capabilities: {
    "sample.lookup": {
      title: "Look up a sample rail concept",
      description:
        "Return a locally configured explanation for a rail, x402, or A2A term.",
      input: {
        type: "object",
        required: ["term"],
        properties: {
          term: {
            type: "string",
            minLength: 1,
            maxLength: 100,
            enum: Object.keys(sampleData),
          },
        },
        additionalProperties: false,
      },
      payment: {
        required: false,
        description: "This example capability is free.",
      },
    },
  },
} as const;
