import { z } from "zod";
import { redactConfig, redactDeep, redactValidationResult } from "../redact.js";
import type { ToolDef } from "./types.js";
import { jsonResult } from "./types.js";

export const readTools: ToolDef[] = [
  {
    name: "cluster_info",
    capability: "read",
    config: {
      title: "Connect cluster info",
      description: "Kafka Connect worker version, commit, and Kafka cluster id.",
      inputSchema: {},
    },
    handler: async (_args, { client, policy }) => {
      policy.guard({ tool: "cluster_info", capability: "read" });
      return jsonResult((await client.clusterInfo()).data);
    },
  },
  {
    name: "list_connectors",
    capability: "read",
    config: {
      title: "List connectors",
      description: "List connector names. Connectors outside the allowlist are filtered out.",
      inputSchema: {},
    },
    handler: async (_args, { client, policy }) => {
      policy.guard({ tool: "list_connectors", capability: "read" });
      const names = (await client.listConnectors()).data.filter((n) => policy.isConnectorAllowed(n));
      return jsonResult(names.sort());
    },
  },
  {
    name: "list_connector_plugins",
    capability: "read",
    config: {
      title: "List connector plugins",
      description: "List the connector plugin classes installed on the worker (incl. Debezium connectors).",
      inputSchema: {},
    },
    handler: async (_args, { client, policy }) => {
      policy.guard({ tool: "list_connector_plugins", capability: "read" });
      return jsonResult((await client.listConnectorPlugins()).data);
    },
  },
  {
    name: "get_connector",
    capability: "read",
    config: {
      title: "Get connector",
      description: "Full connector info (config + tasks). Secret config values are redacted.",
      inputSchema: { name: z.string().describe("Connector name") },
    },
    handler: async (args, { client, policy }) => {
      const name = args.name as string;
      policy.guard({ tool: "get_connector", capability: "read", connector: name });
      return jsonResult(redactDeep((await client.getConnector(name)).data));
    },
  },
  {
    name: "get_connector_config",
    capability: "read",
    config: {
      title: "Get connector config",
      description: "The connector's configuration map. Secret values are redacted.",
      inputSchema: { name: z.string().describe("Connector name") },
    },
    handler: async (args, { client, policy }) => {
      const name = args.name as string;
      policy.guard({ tool: "get_connector_config", capability: "read", connector: name });
      return jsonResult(redactConfig((await client.getConnectorConfig(name)).data));
    },
  },
  {
    name: "get_connector_status",
    capability: "read",
    config: {
      title: "Get connector status",
      description:
        "Connector and task states (RUNNING / PAUSED / FAILED), worker assignment, and failure traces.",
      inputSchema: { name: z.string().describe("Connector name") },
    },
    handler: async (args, { client, policy }) => {
      const name = args.name as string;
      policy.guard({ tool: "get_connector_status", capability: "read", connector: name });
      return jsonResult((await client.getConnectorStatus(name)).data);
    },
  },
  {
    name: "get_connector_topics",
    capability: "read",
    config: {
      title: "Get connector topics",
      description: "The set of topics a connector has read from or written to.",
      inputSchema: { name: z.string().describe("Connector name") },
    },
    handler: async (args, { client, policy }) => {
      const name = args.name as string;
      policy.guard({ tool: "get_connector_topics", capability: "read", connector: name });
      return jsonResult((await client.getConnectorTopics(name)).data);
    },
  },
  {
    name: "validate_connector_config",
    capability: "read",
    config: {
      title: "Validate connector config",
      description:
        "Dry-run a candidate connector config against Kafka Connect's own validators (required fields, types, " +
        "and connector-specific custom checks) WITHOUT creating, starting, or persisting anything. Use this " +
        "before create_connector or update_connector_config to catch mistakes early. Returns per-field errors " +
        "and an error_count; secret-shaped values in the echoed config are redacted.",
      inputSchema: {
        config: z
          .record(z.string(), z.any())
          .describe(
            "Candidate connector config map. Must include 'connector.class' (the connector plugin's fully-qualified " +
              "class name, e.g. io.debezium.connector.postgresql.PostgresConnector). May include 'name' for the " +
              "intended connector name, which is checked against the connector allowlist like any other tool.",
          ),
      },
    },
    handler: async (args, { client, policy }) => {
      const config = (args.config as Record<string, unknown> | undefined) ?? {};
      const name = typeof config.name === "string" ? (config.name as string) : undefined;
      policy.guard({ tool: "validate_connector_config", capability: "read", connector: name });
      const connectorClass = typeof config["connector.class"] === "string" ? (config["connector.class"] as string) : undefined;
      if (!connectorClass) {
        return {
          content: [
            { type: "text" as const, text: "config must include 'connector.class' (the fully-qualified connector plugin class name)." },
          ],
          isError: true,
        };
      }
      const res = await client.validateConnectorConfig(connectorClass, config);
      return jsonResult(redactValidationResult(res.data as Record<string, unknown>));
    },
  },
];
