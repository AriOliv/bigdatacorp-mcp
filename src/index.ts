#!/usr/bin/env node
/**
 * BigDataCorp MCP Server - Model Context Protocol server for the BigBoost API
 * Provides AI assistants with direct access to BigDataCorp's data on people,
 * companies, vehicles, real estate, invoices and more.
 *
 * Docs: https://docs.bigdatacorp.com.br/plataforma/reference
 */

import dotenv from "dotenv";
dotenv.config();

import { pathToFileURL } from "url";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  type Tool,
  type CallToolResult,
  type CallToolRequest,
} from "@modelcontextprotocol/sdk/types.js";

import axios, { type AxiosError } from "axios";

export interface BdcCredentials {
  accessToken: string;
  tokenId: string;
  domain?: string;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /**
   * Path on the BigDataCorp platform (e.g. "/pessoas", "/empresas").
   * All BigBoost endpoints are POST.
   */
  pathTemplate: string;
  /**
   * If set, the tool injects this string as the `Datasets` field of the body
   * unless the caller provides their own. Used by helper/preset tools.
   */
  defaultDatasets?: string;
  /**
   * If set, the tool injects this `q` template, replacing `{value}` with the
   * argument named in `qFromArg`. Used by helper/preset tools.
   */
  qTemplate?: string;
  qFromArg?: string;
  /**
   * For helper tools: extra args to fold into the `q` query string as
   * `;name{value}` pairs (only when the corresponding arg is provided).
   */
  qExtras?: Array<{ key: string; arg: string }>;
}

export const BDC_BASE_URL =
  process.env.BDC_BASE_URL || "https://plataforma.bigdatacorp.com.br";

/**
 * Resolve credentials from env. Tools call this on each invocation so that the
 * server picks up rotated credentials without a restart.
 */
export function getCredentials(): { creds: BdcCredentials | null; error?: string } {
  const accessToken = process.env.BDC_ACCESS_TOKEN || "";
  const tokenId = process.env.BDC_TOKEN_ID || "";
  const domain = process.env.BDC_DOMAIN || undefined;

  if (!accessToken || !tokenId) {
    return {
      creds: null,
      error:
        "Missing BigDataCorp credentials. Set BDC_ACCESS_TOKEN and BDC_TOKEN_ID environment variables. Optionally set BDC_DOMAIN if your tenant requires it.",
    };
  }
  return { creds: { accessToken, tokenId, domain } };
}

/**
 * Sanitize a free-form value for inclusion inside a BigBoost q-key, e.g.
 * `name{Joao Silva}`. Strips braces and semicolons that would corrupt the
 * key/value parser on the server side.
 */
function sanitizeQValue(value: string): string {
  return value.replace(/[{};]/g, "").trim();
}

function buildQueryString(
  template: string,
  fromArg: string,
  args: Record<string, unknown>,
  extras?: Array<{ key: string; arg: string }>,
): string | null {
  const primary = args[fromArg];
  if (typeof primary !== "string" || !primary.trim()) return null;

  const parts: string[] = [template.replace("{value}", sanitizeQValue(primary))];
  if (extras) {
    for (const { key, arg } of extras) {
      const v = args[arg];
      if (typeof v === "string" && v.trim()) {
        parts.push(`${key}{${sanitizeQValue(v)}}`);
      }
    }
  }
  return parts.join(";");
}

// ---------------------------------------------------------------------------
// Tool catalog
// ---------------------------------------------------------------------------
//
// BigBoost is uniform: every endpoint accepts a POST body with `q` (one or
// more `key{value}` segments separated by `;`) and `Datasets` (comma-separated
// dataset names). We expose:
//
//   1. Generic per-entity tools (`bdc_query_*`) that pass q/Datasets through
//      verbatim — most flexible, covers every dataset BDC ever ships.
//   2. Preset/helper tools for the common lookups (CPF, CNPJ, plate, etc.)
//      with sensible default datasets so callers don't have to remember the
//      catalog by heart.
//
// The Datasets catalog evolves on BigDataCorp's side; descriptions point to
// the docs rather than enumerating dataset names that go stale.
//
export const toolDefinitions: McpToolDefinition[] = [
  // ----- Generic per-entity tools -----
  {
    name: "bdc_query_pessoas",
    description:
      "Query the BigBoost /pessoas endpoint for data on a person. Provide `q` as a `;`-joined list of key{value} pairs (e.g. \"doc{12345678901}\" or \"doc{...};name{Joao Silva};birthdate{19900101}\") and `Datasets` as a comma-separated list of dataset names. Available datasets include: basic_data, registration_data, basic_data_with_configurable_recency, addresses_extended, phones_extended, emails_extended, kyc, processes, financial_data, occupation_data, financial_risk, collections, indebtedness_question, demographic_data. See https://docs.bigdatacorp.com.br/plataforma/reference for the full catalog.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description:
            "Query keys joined with `;`. Common keys for people: doc{cpf}, name{full name}, birthdate{YYYYMMDD}.",
        },
        Datasets: {
          type: "string",
          description:
            "Comma-separated dataset names (e.g. \"basic_data,addresses_extended,phones_extended,emails_extended,kyc\"). Use \"basic_data\" if unsure.",
        },
        Limit: {
          type: "number",
          description: "Optional maximum number of records to return.",
        },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/pessoas",
  },
  {
    name: "bdc_query_empresas",
    description:
      "Query the BigBoost /empresas endpoint for data on a company. Provide `q` as a `;`-joined list of key{value} pairs (e.g. \"doc{12345678000123}\" or \"name{Razao Social}\") and `Datasets`. Available datasets include: basic_data, registration_data, addresses_extended, phones_extended, emails_extended, relationships, dynamic_qsa_data, kyc, processes, activity_indicators, company_evolution, collections, economic_group_relationships, financial_market. See https://docs.bigdatacorp.com.br/plataforma/reference.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description:
            "Query keys joined with `;`. Common keys for companies: doc{cnpj}, name{razao social}.",
        },
        Datasets: {
          type: "string",
          description:
            "Comma-separated dataset names (e.g. \"basic_data,addresses_extended,phones_extended,emails_extended,relationships,kyc\").",
        },
        Limit: {
          type: "number",
          description: "Optional maximum number of records to return.",
        },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/empresas",
  },
  {
    name: "bdc_query_veiculos",
    description:
      "Query the BigBoost /veiculos endpoint for data on a vehicle. Provide `q` (e.g. \"licenseplate{ABC1D23}\") and `Datasets` (e.g. \"license_plates\"). Use bdc_veiculo_by_placa for the simple plate lookup.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "Query keys joined with `;`. Example: licenseplate{ABC1D23}.",
        },
        Datasets: {
          type: "string",
          description: "Comma-separated list of vehicle datasets (e.g. \"license_plates\").",
        },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/veiculos",
  },
  {
    name: "bdc_query_imoveis",
    description:
      "Query the BigBoost /imoveis endpoint for data on real estate. Provide `q` (e.g. \"address{Rua X, 123, Bairro Y, City, State}\", \"incadastralrural{...}\", \"sigleimovel{...}\") and `Datasets`.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "Query keys joined with `;`. Examples: address{full address}, incadastralrural{...}.",
        },
        Datasets: {
          type: "string",
          description: "Comma-separated list of real-estate datasets (e.g. \"basic_data,owners,transactions,valuations\").",
        },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/imoveis",
  },
  {
    name: "bdc_query_notas_fiscais",
    description:
      "Query the BigBoost /notas-fiscais endpoint for invoice (NF-e/NFS-e) data. Provide `q` (e.g. \"chavedeacesso{...}\", \"cpfcnpjemitente{...}\") and `Datasets` (e.g. \"basic_data,items,parties\").",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "Query keys joined with `;`. Examples: chavedeacesso{44-digit key}, cpfcnpjemitente{cnpj}.",
        },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/notas-fiscais",
  },
  {
    name: "bdc_query_enderecos",
    description:
      "Query the BigBoost /enderecos endpoint for data tied to an address. Provide `q` (e.g. \"address{full address}\", \"zipcode{12345678}\") and `Datasets`.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Query keys joined with `;`." },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/enderecos",
  },
  {
    name: "bdc_query_telefones",
    description:
      "Query the BigBoost /telefones endpoint for data tied to a phone number. Provide `q` (e.g. \"phone{5521999999999}\") and `Datasets`.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/telefones",
  },
  {
    name: "bdc_query_emails",
    description:
      "Query the BigBoost /emails endpoint for data tied to an email address. Provide `q` (e.g. \"email{user@example.com}\") and `Datasets`.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/emails",
  },
  {
    name: "bdc_query_ips",
    description:
      "Query the BigBoost /ips endpoint for data tied to an IP address. Provide `q` (e.g. \"ip{8.8.8.8}\") and `Datasets`.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/ips",
  },
  {
    name: "bdc_query_dispositivos",
    description:
      "Query the BigBoost /dispositivos endpoint for data tied to a device. Provide `q` (e.g. \"deviceid{...}\") and `Datasets`.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/dispositivos",
  },
  {
    name: "bdc_query_produtos",
    description:
      "Query the BigBoost /produtos endpoint for product data. Provide `q` (e.g. \"gtin{...}\", \"productid{...}\") and `Datasets`.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/produtos",
  },
  {
    name: "bdc_query_processos",
    description:
      "Query the BigBoost /processos endpoint for CADE (antitrust) proceedings. Provide `q` (e.g. \"doc{cnpj}\") and `Datasets` (e.g. \"processes_cade\").",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/processos",
  },
  {
    name: "bdc_query_ondemand",
    description:
      "Query the BigBoost /ondemand endpoint for on-demand (real-time government source) datasets. These are billed and processed per request. Common datasets: ondemand_rf_status_person (Receita Federal CPF status), ondemand_rf_status_company (Receita Federal CNPJ status), ondemand_pgfn_person / ondemand_pgfn_company (PGFN debt), ondemand_labor_lawsuits_certificate_person (ações trabalhistas), ondemand_pf_antecedente_person (PF antecedentes), ondemand_detran_data_vehicle (DETRAN — requires licenseplate{PLATE};uf{UF} in q). See https://docs.bigdatacorp.com.br/plataforma/reference for the full on-demand catalog.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "Query keys. Examples: doc{CPF}, doc{CNPJ}, licenseplate{ABC1D23};uf{SP}",
        },
        Datasets: {
          type: "string",
          description: "Comma-separated on-demand dataset names (e.g. \"ondemand_rf_status_person,ondemand_pgfn_person\").",
        },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/ondemand",
  },

  // ----- History endpoints -----
  {
    name: "bdc_query_pessoas_historico",
    description:
      "Query the BigBoost /pessoas/historico endpoint for historical snapshots of a person's record. Same q/Datasets shape as bdc_query_pessoas.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/pessoas/historico",
  },
  {
    name: "bdc_query_empresas_historico",
    description:
      "Query the BigBoost /empresas/historico endpoint for historical snapshots of a company's record. Same q/Datasets shape as bdc_query_empresas.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        Datasets: { type: "string" },
        Limit: { type: "number" },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/empresas/historico",
  },

  // ----- Helper / preset tools -----
  {
    name: "bdc_pessoa_basic_by_cpf",
    description:
      "Quick lookup of a person by CPF with the basic_data dataset only. Cheap, returns name, registration status, birthdate, gender, etc. Use for an initial probe before requesting heavier datasets.",
    inputSchema: {
      type: "object",
      properties: {
        cpf: { type: "string", description: "CPF, digits only or formatted (the tool strips formatting before sending)." },
      },
      required: ["cpf"],
    },
    pathTemplate: "/pessoas",
    defaultDatasets: "basic_data",
    qTemplate: "doc{{value}}",
    qFromArg: "cpf",
  },
  {
    name: "bdc_pessoa_full_by_cpf",
    description:
      "Lookup of a person by CPF with a broad set of common datasets: basic_data, registration_data, addresses_extended, phones_extended, emails_extended, kyc, processes, financial_risk, collections, demographic_data. Heavier than the basic variant and will incur extra cost.",
    inputSchema: {
      type: "object",
      properties: {
        cpf: { type: "string" },
        fullName: { type: "string", description: "Optional: improves match accuracy and may unlock additional sources." },
        birthdate: { type: "string", description: "Optional, YYYYMMDD." },
      },
      required: ["cpf"],
    },
    pathTemplate: "/pessoas",
    defaultDatasets:
      "basic_data,registration_data,addresses_extended,phones_extended,emails_extended,kyc,processes,financial_risk,collections,demographic_data",
    qTemplate: "doc{{value}}",
    qFromArg: "cpf",
    qExtras: [
      { key: "name", arg: "fullName" },
      { key: "birthdate", arg: "birthdate" },
    ],
  },
  {
    name: "bdc_empresa_basic_by_cnpj",
    description:
      "Quick lookup of a company by CNPJ with the basic_data dataset only.",
    inputSchema: {
      type: "object",
      properties: {
        cnpj: { type: "string", description: "CNPJ, digits only or formatted." },
      },
      required: ["cnpj"],
    },
    pathTemplate: "/empresas",
    defaultDatasets: "basic_data",
    qTemplate: "doc{{value}}",
    qFromArg: "cnpj",
  },
  {
    name: "bdc_empresa_full_by_cnpj",
    description:
      "Lookup of a company by CNPJ with a broad set of datasets: basic_data, registration_data, addresses_extended, phones_extended, emails_extended, relationships, dynamic_qsa_data, kyc, processes, activity_indicators, company_evolution, collections.",
    inputSchema: {
      type: "object",
      properties: {
        cnpj: { type: "string" },
      },
      required: ["cnpj"],
    },
    pathTemplate: "/empresas",
    defaultDatasets:
      "basic_data,registration_data,addresses_extended,phones_extended,emails_extended,relationships,dynamic_qsa_data,kyc,processes,activity_indicators,company_evolution,collections",
    qTemplate: "doc{{value}}",
    qFromArg: "cnpj",
  },
  {
    name: "bdc_veiculo_by_placa",
    description:
      "Lookup of a vehicle by license plate (Mercosul or older format). Returns historical plate data.",
    inputSchema: {
      type: "object",
      properties: {
        placa: { type: "string", description: "License plate, e.g. ABC1D23 or ABC1234." },
      },
      required: ["placa"],
    },
    pathTemplate: "/veiculos",
    defaultDatasets: "license_plates",
    qTemplate: "licenseplate{{value}}",
    qFromArg: "placa",
  },

  // ----- Pricing tool -----
  {
    name: "bdc_get_pricing",
    description:
      "Estimate the cost of a BigDataCorp query WITHOUT fetching the actual data. Pass the same `q` and `Datasets` you intend to use. Useful for checking cost before committing to a full query. Returns per-dataset pricing breakdown.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "Same q you would pass to the data endpoint (e.g. \"doc{12345678901}\").",
        },
        Datasets: {
          type: "string",
          description: "Same Datasets you would pass to the data endpoint.",
        },
      },
      required: ["q", "Datasets"],
    },
    pathTemplate: "/precos",
  },
];

const toolMap = new Map<string, McpToolDefinition>(
  toolDefinitions.map((def) => [def.name, def]),
);

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------
function digitsOnly(value: string): string {
  return value.replace(/\D+/g, "");
}

function buildBody(def: McpToolDefinition, args: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {};

  // q: prefer caller-provided value, otherwise build from template
  if (typeof args["q"] === "string" && args["q"]) {
    body["q"] = args["q"];
  } else if (def.qTemplate && def.qFromArg) {
    // For doc-typed lookups (CPF/CNPJ), strip formatting before insertion.
    const arg = def.qFromArg;
    const isDocLookup = def.qTemplate.startsWith("doc{");
    const normalized = isDocLookup
      ? digitsOnly(String(args[arg] ?? ""))
      : String(args[arg] ?? "");
    const built = buildQueryString(
      def.qTemplate,
      def.qFromArg,
      { ...args, [arg]: normalized },
      def.qExtras,
    );
    if (!built) {
      throw new Error(`Missing required argument '${arg}' for tool ${def.name}.`);
    }
    body["q"] = built;
  }

  // Datasets: caller-provided wins, otherwise fall back to preset default.
  if (typeof args["Datasets"] === "string" && args["Datasets"]) {
    body["Datasets"] = args["Datasets"];
  } else if (def.defaultDatasets) {
    body["Datasets"] = def.defaultDatasets;
  }

  if (typeof args["Limit"] === "number") {
    body["Limit"] = args["Limit"];
  }

  return body;
}

/**
 * Fetch pricing estimate from /precos without consuming the actual data query.
 * Returns the raw pricing response or an error string. Never throws.
 */
async function fetchPricing(
  body: Record<string, unknown>,
  headers: Record<string, string>,
): Promise<{ data: unknown } | { error: string }> {
  const pricingBody = { q: body["q"], Datasets: body["Datasets"] };
  try {
    const res = await axios({
      method: "post",
      url: `${BDC_BASE_URL}/precos`,
      headers,
      data: pricingBody,
      timeout: 15_000,
    });
    return { data: res.data };
  } catch (err) {
    const ax = err as AxiosError<{ Message?: string; message?: string }>;
    const msg =
      ax.response?.data?.Message ||
      ax.response?.data?.message ||
      ax.message ||
      "unknown error";
    return { error: `${ax.response?.status ?? "network"}: ${msg}` };
  }
}

export async function executeTool(
  def: McpToolDefinition,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  const { creds, error } = getCredentials();
  if (!creds) {
    return {
      content: [{ type: "text", text: error! }],
      isError: true,
    };
  }

  let body: Record<string, unknown>;
  try {
    body = buildBody(def, args);
  } catch (e) {
    return {
      content: [{ type: "text", text: (e as Error).message }],
      isError: true,
    };
  }

  if (!body["q"]) {
    return {
      content: [{ type: "text", text: `Missing required 'q' parameter for tool ${def.name}.` }],
      isError: true,
    };
  }
  if (!body["Datasets"]) {
    return {
      content: [{ type: "text", text: `Missing required 'Datasets' parameter for tool ${def.name}.` }],
      isError: true,
    };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    AccessToken: creds.accessToken,
    TokenId: creds.tokenId,
  };
  if (creds.domain) headers["Domain"] = creds.domain;

  // bdc_get_pricing only fetches pricing — no data call.
  if (def.pathTemplate === "/precos") {
    const pricing = await fetchPricing(body, headers);
    if ("error" in pricing) {
      return {
        content: [{ type: "text", text: `Pricing API error: ${pricing.error}` }],
        isError: true,
      };
    }
    return {
      content: [{ type: "text", text: JSON.stringify(pricing.data, null, 2) }],
    };
  }

  // For all data tools: fetch pricing and data in parallel, return both.
  const [pricingResult, dataResult] = await Promise.allSettled([
    fetchPricing(body, headers),
    axios({
      method: "post",
      url: `${BDC_BASE_URL}${def.pathTemplate}`,
      headers,
      data: body,
      timeout: 60_000,
    }),
  ]);

  // Build pricing section
  let pricingSection: string;
  if (pricingResult.status === "fulfilled") {
    const p = pricingResult.value;
    if ("error" in p) {
      pricingSection = `⚠️ Estimativa de custo indisponível: ${p.error}`;
    } else {
      pricingSection = `💰 Estimativa de custo:\n${JSON.stringify(p.data, null, 2)}`;
    }
  } else {
    pricingSection = `⚠️ Estimativa de custo indisponível: ${String(pricingResult.reason)}`;
  }

  // Build data section
  if (dataResult.status === "rejected") {
    const ax = dataResult.reason as AxiosError<{ Message?: string; message?: string; error?: string }>;
    const status = ax.response?.status;
    const d = ax.response?.data;
    const msg = d?.Message || d?.message || d?.error || ax.message || "Unknown error";
    return {
      content: [
        {
          type: "text",
          text: `${pricingSection}\n\n---\n\n❌ BigDataCorp API Error (${status ?? "unknown"}): ${msg}`,
        },
      ],
      isError: true,
    };
  }

  const dataSection = JSON.stringify(dataResult.value.data, null, 2);
  return {
    content: [
      {
        type: "text",
        text: `${pricingSection}\n\n---\n\n📦 Dados:\n${dataSection}`,
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------
export const MCP_INSTRUCTIONS = `
Você está usando o servidor BigDataCorp MCP. Cada chamada de dados à API BigBoost tem custo — datasets adicionais cobram mais.

Antes de chamar qualquer ferramenta de dados (bdc_query_*, bdc_pessoa_*, bdc_empresa_*, bdc_veiculo_*), **sugira ao usuário verificar o preço** com bdc_get_pricing usando os mesmos parâmetros q e Datasets. Isso evita surpresas na fatura.

Todas as respostas de dados já incluem automaticamente a estimativa de custo da consulta realizada.

Dica: comece sempre pelo dataset mais barato (ex: basic_data) e expanda conforme necessário.
`.trim();

const mcpServer = new McpServer(
  { name: "@bigdatacorp/mcp", version: "0.1.0" },
  { capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS },
);

const server = mcpServer.server;

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const tools: Tool[] = toolDefinitions.map((def) => ({
    name: def.name,
    description: def.description,
    inputSchema: { type: "object" as const, ...def.inputSchema },
  }));
  return { tools };
});

server.setRequestHandler(CallToolRequestSchema, async (request: CallToolRequest) => {
  const { name, arguments: args } = request.params;
  const def = toolMap.get(name);
  if (!def) {
    return {
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
      isError: true,
    };
  }
  return executeTool(def, (args as Record<string, unknown>) || {});
});

export async function main() {
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
}

const isEntrypoint = (() => {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export { mcpServer };
