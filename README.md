# BigDataCorp MCP Server <img src="assets/logo.png" align="right" width="102"/>

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A520-brightgreen.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue.svg)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%20HTTP-purple.svg)](https://modelcontextprotocol.io/)

Unofficial [Model Context Protocol](https://modelcontextprotocol.io/) server for [BigDataCorp](https://www.bigdatacorp.com.br) — Brazil's largest data enrichment platform. Query KYC, KYB, vehicles, real estate, invoices, phones, emails, IPs and on-demand government sources through any AI assistant that speaks MCP.

> Not affiliated with BigDataCorp. Wraps the BigBoost API with credentials you supply.

## What This MCP Server Does

This MCP server gives AI assistants (Claude Code, Claude Desktop, Cursor, Codex, etc.) direct access to BigDataCorp's BigBoost data platform. It exposes 21 tools that let an AI:

- 🧑 Look up people by CPF — name, addresses, phones, emails, KYC, financial risk, debts
- 🏢 Look up companies by CNPJ — registration, shareholders (QSA), KYC, processes, credit
- 🚗 Query vehicles by license plate — historical registration and ownership data
- 🏠 Search real estate properties by address or rural property code
- 📄 Retrieve fiscal invoices (NF-e / NFS-e) by access key or emitter document
- 📍 Enrich addresses, phones, emails, IPs and device IDs with BigBoost datasets
- ⚡ Trigger on-demand government sources (Receita Federal, PGFN, DETRAN, PF antecedentes)
- 💰 Estimate query cost before committing to a full request

## Two Transport Modes

| Mode | Transport | Auth | Best for |
| --- | --- | --- | --- |
| **stdio** | Standard input / output | env vars | Single-developer, local CLI / Claude Desktop |
| **HTTP** | Streamable HTTP | env vars (single-tenant) | Hosted internal use, shared team deployments |

Both modes share the same tool definitions and credentials. Pick the one that fits your infrastructure.

## Credentials

BigBoost authenticates with two headers — `AccessToken` and `TokenId` — issued from your BDC tenant. Some tenants also require a `Domain` header.

```bash
export BDC_ACCESS_TOKEN="..."
export BDC_TOKEN_ID="..."
export BDC_DOMAIN="..."           # optional — required by some tenants
export BDC_BASE_URL="https://plataforma.bigdatacorp.com.br"  # default
```

You can get these from your BigDataCorp account manager or from the [BigBoost console](https://plataforma.bigdatacorp.com.br).

## Prerequisites

- [Node.js](https://nodejs.org/en/download) **≥ 20**
- A BigDataCorp account with BigBoost API access
- `BDC_ACCESS_TOKEN` and `BDC_TOKEN_ID` from your tenant

Check your install with `node -v` and `npm -v`.

## Installation

### 1. Clone and build

```bash
git clone https://github.com/AriOliv/bigdatacorp-mcp.git
cd bigdatacorp-mcp
npm install
npm run build
```

### 2. Pick a mode

#### Option A — stdio (Claude Desktop / Claude Code / Cursor / Windsurf)

##### Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "bigdatacorp": {
      "command": "node",
      "args": ["/absolute/path/to/bigdatacorp-mcp/build/index.js"],
      "env": {
        "BDC_ACCESS_TOKEN": "...",
        "BDC_TOKEN_ID": "...",
        "BDC_DOMAIN": "..."
      }
    }
  }
}
```

##### Claude Code

```bash
claude mcp add --transport stdio --scope user bigdatacorp \
  --env BDC_ACCESS_TOKEN=... \
  --env BDC_TOKEN_ID=... \
  --env BDC_DOMAIN=... \
  -- node /absolute/path/to/bigdatacorp-mcp/build/index.js
```

##### Cursor

Add to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "bigdatacorp": {
      "command": "node",
      "args": ["/absolute/path/to/bigdatacorp-mcp/build/index.js"],
      "env": {
        "BDC_ACCESS_TOKEN": "...",
        "BDC_TOKEN_ID": "...",
        "BDC_DOMAIN": "..."
      }
    }
  }
}
```

#### Option B — HTTP (hosted / team use)

```bash
BDC_ACCESS_TOKEN=... BDC_TOKEN_ID=... BDC_DOMAIN=... PORT=3000 \
  npm run start:http

# Verify
curl http://localhost:3000/healthz
```

Then register with your client:

```bash
claude mcp add bigdatacorp --transport http http://localhost:3000/mcp
```

Or via Docker:

```bash
docker build -t bigdatacorp-mcp .
docker run -d --name bigdatacorp-mcp -p 3000:3000 \
  -e BDC_ACCESS_TOKEN=... \
  -e BDC_TOKEN_ID=... \
  -e BDC_DOMAIN=... \
  bigdatacorp-mcp
```

> The HTTP server uses a single set of BDC credentials for the whole process. Layer your own per-user auth in front of `/mcp` if you need multi-tenant isolation.

## Available Tools

### Generic per-entity tools

Pass `q` (one or more `key{value}` segments separated by `;`) and `Datasets` (comma-separated) verbatim. Use these to access anything in the BigBoost catalog, including newly-shipped datasets not covered by the helper tools.

| Tool | Endpoint | Common `q` keys |
| --- | --- | --- |
| `bdc_query_pessoas` | `/pessoas` | `doc{CPF}`, `name{...}`, `birthdate{YYYYMMDD}` |
| `bdc_query_empresas` | `/empresas` | `doc{CNPJ}`, `name{razao social}` |
| `bdc_query_veiculos` | `/veiculos` | `licenseplate{ABC1D23}` |
| `bdc_query_imoveis` | `/imoveis` | `address{full address}`, `incadastralrural{...}` |
| `bdc_query_notas_fiscais` | `/notas-fiscais` | `chavedeacesso{44-digit key}`, `cpfcnpjemitente{cnpj}` |
| `bdc_query_enderecos` | `/enderecos` | `zipcode{CEP}`, `address{...}` |
| `bdc_query_telefones` | `/telefones` | `phone{DDD+number}` |
| `bdc_query_emails` | `/emails` | `email{user@example.com}` |
| `bdc_query_ips` | `/ips` | `ip{x.x.x.x}` |
| `bdc_query_dispositivos` | `/dispositivos` | `deviceid{...}` |
| `bdc_query_produtos` | `/produtos` | `gtin{...}`, `productid{...}` |
| `bdc_query_processos` | `/processos` | `doc{CNPJ}` |
| `bdc_query_ondemand` | `/ondemand` | `doc{CPF\|CNPJ}`, `licenseplate{PLATE};uf{UF}` |
| `bdc_query_pessoas_historico` | `/pessoas/historico` | `doc{CPF}` |
| `bdc_query_empresas_historico` | `/empresas/historico` | `doc{CNPJ}` |

<details>
<summary>Confirmed dataset names by entity type</summary>

**pessoas:** `basic_data` · `registration_data` · `basic_data_with_configurable_recency` · `addresses_extended` · `phones_extended` · `emails_extended` · `kyc` · `processes` · `financial_data` · `occupation_data` · `financial_risk` · `collections` · `indebtedness_question` · `demographic_data`

**empresas:** `basic_data` · `registration_data` · `addresses_extended` · `phones_extended` · `emails_extended` · `relationships` · `dynamic_qsa_data` · `kyc` · `processes` · `activity_indicators` · `company_evolution` · `collections` · `economic_group_relationships` · `financial_market`

**endereços:** `companies_statistics` · `counties_map`

**veículos:** `license_plates`

**on-demand:** `ondemand_rf_status_person` · `ondemand_rf_status_company` · `ondemand_pgfn_person` · `ondemand_pgfn_company` · `ondemand_labor_lawsuits_certificate_person` · `ondemand_pf_antecedente_person` · `ondemand_detran_data_vehicle`

</details>

### 🧑 People helpers

| Tool | Behavior |
| --- | --- |
| `bdc_pessoa_basic_by_cpf` | `/pessoas` with `basic_data` only — cheap first probe |
| `bdc_pessoa_full_by_cpf` | `/pessoas` with `basic_data, registration_data, addresses_extended, phones_extended, emails_extended, kyc, processes, financial_risk, collections, demographic_data` |

CPF is normalized (digits only) before being sent. `bdc_pessoa_full_by_cpf` accepts optional `fullName` and `birthdate` to improve match accuracy.

### 🏢 Company helpers

| Tool | Behavior |
| --- | --- |
| `bdc_empresa_basic_by_cnpj` | `/empresas` with `basic_data` only |
| `bdc_empresa_full_by_cnpj` | `/empresas` with `basic_data, registration_data, addresses_extended, phones_extended, emails_extended, relationships, dynamic_qsa_data, kyc, processes, activity_indicators, company_evolution, collections` |

### 🚗 Vehicle helper

| Tool | Behavior |
| --- | --- |
| `bdc_veiculo_by_placa` | `/veiculos` with `license_plates` — accepts Mercosul or older plate format |

### 💰 Pricing

| Tool | Behavior |
| --- | --- |
| `bdc_get_pricing` | Estimate cost of a query WITHOUT fetching data — pass the same `q` and `Datasets` you intend to use |

## Example Prompts

Once connected, ask your AI assistant:

```
"quem é o titular do CPF 123.456.789-00?"

"me dê o quadro societário e os endereços do CNPJ 12.345.678/0001-99"

"qual o histórico de propriedade da placa ABC1D23?"

"verifique se o CPF 111.222.333-44 tem dívidas ativas na PGFN"

"qual o status do CPF 987.654.321-00 na Receita Federal?"

"me dê todos os telefones e emails vinculados ao CNPJ 98.765.432/0001-10"

"quanto vai custar consultar os datasets kyc e financial_risk para um CPF?"

"pesquise dados do imóvel na Av. Paulista, 1374, São Paulo, SP"
```

> [!TIP]
> Use `bdc_get_pricing` before running heavy multi-dataset queries. The `*_basic_*` helpers are cheap probes — start there and escalate to `*_full_*` only when needed.

> [!CAUTION]
> On-demand datasets (`bdc_query_ondemand`) hit live government sources and are billed per request. Always confirm with the user before calling.

## Architecture

```
┌──────────────────┐                  ┌──────────────────────┐    AccessToken + TokenId     ┌─────────────────────┐
│  AI assistant    │◄────────────────►│  bigdatacorp-mcp     │◄────────────────────────────►│  BigBoost API       │
│  (Claude/Cursor) │  stdio or HTTP   │  (Node.js + MCP SDK) │   POST /pessoas /empresas    │  (BigDataCorp)      │
└──────────────────┘                  └──────────────────────┘   POST /veiculos /ondemand   └─────────────────────┘
                                                                  POST /precos ...
```

- **Stateless transport**: each `/mcp` call creates a fresh `StreamableHTTPServerTransport` + `McpServer` — safe for concurrent clients.
- **Live credential resolution**: credentials are read from env on every tool invocation, so you can rotate tokens without restarting the process.
- **Single codebase, two entrypoints**: `build/index.js` (stdio) and `build/http-server.js` (HTTP) share the same tool definitions and execution logic from `src/index.ts`.
- **CPF/CNPJ normalisation**: helper tools strip non-digit characters before sending, so callers can pass formatted or raw documents.

## Cost & Rate Limits

BigBoost charges per dataset per query and enforces per-token rate limits. A few guidelines:

- **Probe first**: `bdc_pessoa_basic_by_cpf` / `bdc_empresa_basic_by_cnpj` return basic registration data for a fraction of the cost of the full variants.
- **Check price first**: call `bdc_get_pricing` with the same `q` and `Datasets` you plan to use before committing to large bundles.
- **On-demand is expensive**: `/ondemand` datasets trigger live government queries — confirm cost and necessity with the user before calling.

The full dataset catalog and pricing live at <https://docs.bigdatacorp.com.br/plataforma/reference>.

## Development

```bash
npm install
npm run typecheck    # tsc --noEmit
npm run build        # tsc → build/
node build/index.js          # stdio mode
node build/http-server.js    # HTTP mode
```

Project layout:

```
src/
  index.ts          tool definitions + executeTool dispatcher + stdio entry
  http-server.ts    Express + Streamable HTTP transport
```

## Security & Disclaimer

- 🔒 Credentials are read from env at runtime — never written to disk or logged.
- 🚫 Don't commit `.env` files or any file containing `BDC_ACCESS_TOKEN` / `BDC_TOKEN_ID`. The `.gitignore` blocks common spots.
- ⚠️ **Unofficial**. This is an independent wrapper around the BigBoost REST API. BigDataCorp does not endorse or support this project. API endpoints and authentication schemes can change without notice.
- 🛡️ The HTTP server is single-tenant by design. If you deploy it for multiple users, add your own per-user auth layer in front of `/mcp`.
- 💸 `bdc_query_ondemand` charges real money per call. Always confirm the intent with the user before executing.
- 🇧🇷 CPF and CNPJ are sensitive personal data under LGPD. Use this server only for lawful purposes with proper data subject consent or a legitimate legal basis.

## Contributing

Issues and PRs welcome. When opening an issue please include:

- Output of `npm run typecheck`
- Whether you're using stdio or HTTP mode
- Redacted request/response (no tokens) when reporting an API failure

## License

Released under the [MIT License](LICENSE).

---

Made by Ari and Claude a.k.a Claudão.
