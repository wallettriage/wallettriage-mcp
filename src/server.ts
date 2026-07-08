#!/usr/bin/env node
/**
 * WalletTriage MCP server (Fase 2).
 *
 * Expoe a consulta de risco PAGA (x402) como ferramenta para agentes de IA.
 * O agente configura sua chave de sessao (EVM_PRIVATE_KEY) uma vez; cada chamada
 * da ferramenta assina o pagamento EIP-3009 localmente (sem prompt) e consome o
 * gateway. Wallet session validada na Fase 1: zero interacao por chamada.
 *
 * Stateless: este servidor nao persiste nada do consulente — repassa a consulta
 * e devolve a resposta. IDIOMA: descricoes/erros das ferramentas em INGLES.
 *
 *   npm start          (stdio — plugavel no Claude Desktop/Code, Cursor etc.)
 */
import { config } from 'dotenv';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { privateKeyToAccount } from 'viem/accounts';
import { isAddress } from 'viem';

// quiet: dotenv v17 logs "injecting env" no STDOUT, que no MCP stdio e o
// canal JSON-RPC — corrompe o stream do cliente (visto no deploy 2026-07-08).
config({ quiet: true });

const gatewayUrl = process.env.GATEWAY_URL ?? 'https://api.wallettriage.com';
const evmPrivateKey = process.env.EVM_PRIVATE_KEY as `0x${string}` | undefined;
const defaultChain = process.env.DEFAULT_SCAN_CHAIN ?? 'eth';
/**
 * Teto por pagamento (checkup Fase 2, A2): recusa requisitos 402 acima deste
 * valor. Unidades atomicas de USDC (6 decimais). Default US$ 0,10.
 */
const maxPaymentAtomic = BigInt(process.env.MAX_PAYMENT_ATOMIC ?? '100000');

if (!evmPrivateKey) {
  console.error(
    'EVM_PRIVATE_KEY is required: the session key that signs x402 payments (USDC on Base). Use a dedicated low-balance wallet.',
  );
  process.exit(1);
}
if (!/^0x[0-9a-fA-F]{64}$/.test(evmPrivateKey)) {
  console.error(
    'EVM_PRIVATE_KEY is malformed: expected 0x followed by 64 hex characters (the PRIVATE key of the session wallet, not its address). Check for missing 0x, whitespace or placeholder text.',
  );
  process.exit(1);
}

// Checkup Fase 2 (A2): pagamento x402 viaja em header; sem TLS um MITM pode
// adulterar o valor cobrado. Gateway remoto DEVE ser https.
const gw = new URL(gatewayUrl);
const isLocal = ['localhost', '127.0.0.1', '::1'].includes(gw.hostname);
if (gw.protocol !== 'https:' && !isLocal) {
  console.error(
    `GATEWAY_URL must use https for non-local hosts (got ${gw.protocol}//${gw.host}). Refusing to sign payments over plaintext.`,
  );
  process.exit(1);
}

const signer = privateKeyToAccount(evmPrivateKey);
const client = new x402Client();
client.register('eip155:*', new ExactEvmScheme(signer));
// Checkup Fase 2 (A2): descarta qualquer requisito de pagamento acima do teto.
// Se nada sobrar, a chamada falha em vez de assinar um valor inflado.
client.registerPolicy((_version, requirements) => {
  const withinCap = requirements.filter(
    (r) => BigInt(r.amount) <= maxPaymentAtomic,
  );
  if (withinCap.length === 0) {
    console.error(
      `x402 payment refused: all payment requirements exceed the cap of ${maxPaymentAtomic} atomic units (MAX_PAYMENT_ATOMIC).`,
    );
  }
  return withinCap;
});
const fetchWithPayment = wrapFetchWithPayment(fetch, client);

const server = new McpServer({
  name: 'wallettriage',
  version: '0.1.2',
});

server.tool(
  'check_address_risk',
  'Real-time risk check for an EVM wallet address BEFORE acting on it. Cross-references active ERC20 approvals with a live exploit threat feed (contracts under attack right now). Returns risk_score (0-100), risk_level (low/medium/high/critical) and actionable findings. PAID per query via x402 (USDC on Base) using the configured session key — no signup, no API key.',
  {
    address: z.string().describe('EVM address to check (0x...)'),
    chain: z
      .string()
      .optional()
      .describe(`Chain to scan: eth, base, polygon, arbitrum, optimism, bsc. Default: ${defaultChain}`),
  },
  async ({ address, chain }) => {
    if (!isAddress(address)) {
      return {
        isError: true,
        content: [{ type: 'text', text: `invalid_address: "${address}" is not a valid EVM address.` }],
      };
    }
    // Checkup Fase 2 (B2): query montada com URLSearchParams (sem injecao).
    const url = new URL('/scan', gatewayUrl);
    url.searchParams.set('address', address);
    url.searchParams.set('chain', chain ?? defaultChain);
    try {
      const res = await fetchWithPayment(url, { method: 'GET' });
      const body = await res.text();
      if (!res.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Gateway error (HTTP ${res.status}): ${body.slice(0, 500)}` }],
        };
      }
      return { content: [{ type: 'text', text: body }] };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Payment or network failure calling ${gatewayUrl}: ${(err as Error).message}${(err as Error & { cause?: Error }).cause ? ` (cause: ${(err as Error & { cause?: Error }).cause})` : ''}. Check GATEWAY_URL and the session wallet USDC balance on Base.`,
          },
        ],
      };
    }
  },
);

server.tool(
  'get_pricing',
  'Free: returns WalletTriage service status and the current price per risk query (paid via x402, USDC on Base).',
  {},
  async () => {
    try {
      const res = await fetch(`${gatewayUrl}/health`);
      return { content: [{ type: 'text', text: await res.text() }] };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Gateway unreachable at ${gatewayUrl}/health: ${(err as Error).message}${(err as Error & { cause?: Error }).cause ? ` (cause: ${(err as Error & { cause?: Error }).cause})` : ''}. Check GATEWAY_URL (defaults to https://api.wallettriage.com; use http://localhost:4021 for a local gateway).`,
          },
        ],
      };
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`wallettriage MCP server ready (gateway: ${gatewayUrl}, payer: ${signer.address})`);
