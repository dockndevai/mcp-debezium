import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AppConfig } from "../src/config.js";
import { ConnectClient } from "../src/connect/client.js";
import { buildServer } from "../src/server.js";

const config = (over: Partial<AppConfig["security"]> = {}): AppConfig => ({
  connection: { baseUrl: "http://connect.invalid:8083", requestTimeout: 1000 },
  security: {
    mode: "read-only",
    connectorAllowlist: [],
    protectedConnectors: [],
    allowDelete: false,
    dryRun: false,
    auditLog: false,
    requireHumanApproval: false,
    ...over,
  },
});

async function connect(security: Partial<AppConfig["security"]> = {}) {
  const { server, enabled } = buildServer(config(security));
  const client = new Client({ name: "t", version: "0" }, { capabilities: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, enabled };
}

const text = (r: unknown) => ((r as { content: Array<{ text: string }> }).content[0]?.text ?? "");
const isError = (r: unknown) => Boolean((r as { isError?: boolean }).isError);

const VALIDATE_RESPONSE = {
  name: "io.debezium.connector.postgresql.PostgresConnector",
  error_count: 1,
  configs: [
    { definition: { name: "database.hostname" }, value: { name: "database.hostname", value: "db1", errors: [] } },
    {
      definition: { name: "database.password" },
      value: { name: "database.password", value: "hunter2", recommended_values: [], errors: ["Missing required configuration"] },
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("validate_connector_config", () => {
  it("is registered in read-only mode (no write/admin access needed)", async () => {
    const { enabled } = await connect();
    expect(enabled).toContain("validate_connector_config");
  });

  it("calls the Connect validate endpoint with the plugin class from connector.class and redacts secrets", async () => {
    const validate = vi
      .spyOn(ConnectClient.prototype, "validateConnectorConfig")
      .mockResolvedValue({ status: 200, data: VALIDATE_RESPONSE });
    const { client } = await connect();
    const res = await client.callTool({
      name: "validate_connector_config",
      arguments: {
        config: {
          "connector.class": "io.debezium.connector.postgresql.PostgresConnector",
          "database.hostname": "db1",
          "database.password": "hunter2",
        },
      },
    });
    expect(validate).toHaveBeenCalledWith(
      "io.debezium.connector.postgresql.PostgresConnector",
      expect.objectContaining({ "database.password": "hunter2" }),
    );
    const out = text(res);
    expect(out).not.toContain("hunter2");
    expect(out).toContain("***REDACTED***");
    expect(out).toContain('"error_count": 1');
  });

  it("rejects a config with no connector.class without calling Kafka Connect", async () => {
    const validate = vi.spyOn(ConnectClient.prototype, "validateConnectorConfig");
    const { client } = await connect();
    const res = await client.callTool({ name: "validate_connector_config", arguments: { config: { "database.hostname": "db1" } } });
    expect(validate).not.toHaveBeenCalled();
    expect(isError(res)).toBe(true);
    expect(text(res)).toContain("connector.class");
  });

  it("honors the connector allowlist for an intended name without ever reaching Kafka Connect", async () => {
    const validate = vi.spyOn(ConnectClient.prototype, "validateConnectorConfig");
    const { client } = await connect({ connectorAllowlist: ["pg-orders"] });
    const res = await client.callTool({
      name: "validate_connector_config",
      arguments: { config: { name: "mysql-x", "connector.class": "io.debezium.connector.mysql.MySqlConnector" } },
    });
    expect(validate).not.toHaveBeenCalled();
    expect(text(res)).toContain("Policy denied");
  });
});
