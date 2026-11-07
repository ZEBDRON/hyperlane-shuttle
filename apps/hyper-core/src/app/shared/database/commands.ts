import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { EntityManager } from 'typeorm';
/** Scope must include authenticated actor + operation; callers pass canonical request JSON. */
export async function idempotent<T>(tx: EntityManager, scope: string, key: string, canonicalRequest: string, work: () => Promise<T>): Promise<T> {
  if (!/^[\w-]{16,128}$/.test(key) || !scope || scope.length > 100) throw new ConflictException('Invalid idempotency scope or key');
  const hash = createHash('sha256').update(canonicalRequest).digest('hex');
  // The unique key serializes contenders, within the application's single transaction.
  await tx.query('INSERT INTO hyper_core_commands(scope,command_key,request_hash) VALUES(?,?,?) ON DUPLICATE KEY UPDATE command_key=command_key', [scope, key, hash]);
  const [row] = await tx.query('SELECT request_hash,response FROM hyper_core_commands WHERE scope=? AND command_key=? FOR UPDATE', [scope, key]);
  if (row.request_hash !== hash) throw new ConflictException('Idempotency key reused with a different request');
  if (row.response !== null) return typeof row.response === 'string' ? JSON.parse(row.response) : row.response;
  const result = await work();
  const response = JSON.stringify(result);
  if (response === undefined) throw new Error('Idempotent commands must return a JSON response');
  await tx.query('UPDATE hyper_core_commands SET response=? WHERE scope=? AND command_key=?', [response, scope, key]);
  return result;
}
export async function enqueue(tx: EntityManager, topic: string, dedupeKey: string, payload: unknown) {
  await tx.query('INSERT INTO hyper_core_outbox(topic,dedupe_key,payload,available_at) VALUES(?,?,?,UTC_TIMESTAMP(3))', [topic, dedupeKey, JSON.stringify(payload)]);
}
