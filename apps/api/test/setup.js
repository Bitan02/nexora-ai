import '../../../scripts/load-env.js';

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL?.includes('nexora_test')) {
  throw new Error('Refusing to run integration tests: DATABASE_URL is not the nexora_test database. Use `npm test`.');
}
