#!/usr/bin/env node
/* Gera o SQL para criar/atualizar um administrador no D1.
 * Uso: node scripts/create-admin.mjs <email> <senha> [--no-force-change]
 * Depois execute o SQL gerado com:
 *   wrangler d1 execute msestetica-db --remote --command "<sql>"
 */

import { pbkdf2Sync, randomBytes } from 'node:crypto';

const [, , rawEmail, password, flag] = process.argv;
const email = String(rawEmail || '').trim().toLowerCase();

if (!email || !email.includes('@') || !password || password.length < 8) {
  console.error('Uso: node scripts/create-admin.mjs <email> <senha> (senha com no mínimo 8 caracteres)');
  process.exit(1);
}

const iterations = 100000;
const salt = randomBytes(16).toString('base64');
const hash = pbkdf2Sync(password, Buffer.from(salt, 'base64'), iterations, 32, 'sha256').toString(
  'base64'
);
const mustChange = flag === '--no-force-change' ? 0 : 1;
const escapeSql = (value) => String(value).replace(/'/g, "''");

const sql = `INSERT INTO admins (email, password_hash, password_salt, password_iterations, must_change_password, updated_at)
VALUES ('${escapeSql(email)}', '${hash}', '${salt}', ${iterations}, ${mustChange}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT(email) DO UPDATE SET
  password_hash = excluded.password_hash,
  password_salt = excluded.password_salt,
  password_iterations = excluded.password_iterations,
  must_change_password = excluded.must_change_password,
  updated_at = excluded.updated_at;`;

console.log(sql);
