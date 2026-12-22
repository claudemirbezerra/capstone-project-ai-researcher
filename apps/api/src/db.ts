import { Pool } from 'pg';

// Teto de espera pelo banco no /health. Curto de propósito: um health check que fica pendurado
// é pior do que um que responde "degraded" rápido (o Cloud Run e o front também têm timeout).
const HEALTH_TIMEOUT_MS = 2000;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Cobre o caso "não consegui abrir a conexão" (host fora do ar, porta fechada, rede travada).
  connectionTimeoutMillis: HEALTH_TIMEOUT_MS,
  // Cobre o caso "conectei, mas a query não volta" (banco travado, failover em andamento).
  // Sem isso, só o timeout de conexão existiria e o SELECT 1 poderia esperar indefinidamente.
  query_timeout: HEALTH_TIMEOUT_MS,
});

// Erro em cliente ocioso do pool (ex.: banco derrubou a conexão) emite 'error' no Pool.
// Sem esse listener, o Node trata como exceção não tratada e derruba o processo inteiro —
// exatamente o que a degradação graciosa do /health existe pra evitar.
pool.on('error', (error) => {
  console.error('Erro em cliente ocioso do pool do Postgres:', error);
});

export async function checkDatabase(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (error) {
    // Nunca propaga: banco fora do ar vira "degraded", não exceção. Mas registra o motivo —
    // sem isso, um host errado na DATABASE_URL (ex.: `postgres` em vez de `localhost`) é invisível.
    console.warn('Health check do Postgres falhou:', describeError(error));
    return false;
  }
}

// Conexão recusada em `localhost` chega como AggregateError (o Node tenta IPv6 e IPv4) com
// `message` vazio e só o `code` preenchido (ex.: ECONNREFUSED). Daí o fallback em cadeia.
function describeError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    return error.message || code || error.name;
  }
  return String(error);
}
