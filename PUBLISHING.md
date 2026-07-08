# PUBLISHING.md — publicar o `wallettriage-mcp` (npm + MCP Registry)

Runbook do passo 2 da DISTRIBUICAO-FASE3. Interno (PT); o pacote é EN.

## O que já está pronto no repositório

- `package.json` com `mcpName: io.github.wallettriage/wallettriage-mcp`,
  `repository`, `bugs`, `files: ["dist"]`, `prepublishOnly` (typecheck + build).
- `server.json` no schema oficial do MCP Registry (package npm + env vars).
- `README.md` com o marcador `<!-- mcp-name: io.github.wallettriage/wallettriage-mcp -->`.
- **Invariante que o registry valida:** os TRÊS têm que casar exatamente —
  `server.json.name` == `package.json.mcpName` == marcador do README.

## ⚠️ CONFIRMAR ANTES: o namespace

Usei `io.github.wallettriage/...`, assumindo o **GitHub org `wallettriage`**
(reservado na DECISOES #9). Se você for publicar sob a sua conta pessoal em vez
do org, troque `wallettriage` pelo seu usuário do GitHub nos TRÊS lugares acima.
O `mcp-publisher login github` precisa que você seja dono/membro do org/usuário
do namespace.

Também assumi um repo público `github.com/wallettriage/wallettriage-mcp` no
`repository`. O código do MCP é um cliente x402 fino (NÃO tem as regras/limiares
de detecção — essas ficam no gateway/signal-b, que seguem no repo privado), então
é seguro deixá-lo público. Crie esse repo público antes de publicar.

## 1. Publicar no npm

```bash
cd mcp
npm ci                       # instala deps limpas
npm run build                # gera dist/server.js (o bin); prepublishOnly repete
npm login                    # se ainda não estiver logado
npm publish --access public  # nome é unscoped, mas --access public não atrapalha
```

Conferir:

```bash
npm view wallettriage-mcp version
npm view wallettriage-mcp mcpName   # tem que sair io.github.wallettriage/wallettriage-mcp
```

**Pegadinha do nome despublicado (relacionado ao "sumiu do org"):** se um nome
foi publicado e despublicado há < 24h, o npm BLOQUEIA republicar o mesmo
nome/versão por 24h. Se `npm publish` reclamar disso, suba a versão em
`package.json` E em `server.json` (mantendo as duas iguais) — ex.: `0.1.3` — e
publique de novo.

## 2. Publicar no MCP Registry (mcp-publisher)

Instale o CLI `mcp-publisher` (confirme o método atual no guia oficial —
https://modelcontextprotocol.io ; normalmente Homebrew `brew install mcp-publisher`
ou binário das releases do `modelcontextprotocol/registry`).

```bash
cd mcp
mcp-publisher login github    # OAuth; use a conta dona do org `wallettriage`
mcp-publisher publish         # lê ./server.json
```

O registry vai: (a) checar que você controla `io.github.wallettriage` (login),
(b) baixar `wallettriage-mcp` do npm e conferir que o `mcpName` publicado bate
com o `name` do server.json (prova de posse do pacote).

Conferir a listagem:

```bash
curl "https://registry.modelcontextprotocol.io/v0/servers?search=wallettriage"
```

## 3. Manutenção

A cada release: subir a versão nos 3 pontos que precisam casar em versão —
`package.json.version`, `server.json.version` e `packages[0].version` — além do
`version` do `McpServer` em `src/server.ts`. Depois `npm publish` e
`mcp-publisher publish` de novo.

## Efeito colateral (feito 2026-07-08)

Para o pacote publicado funcionar out-of-the-box, o default de `GATEWAY_URL`
passou de `http://localhost:4021` para `https://api.wallettriage.com`
(`src/server.ts`). Dev local agora precisa setar `GATEWAY_URL=http://localhost:4021`
explicitamente (o README já diz isso).
