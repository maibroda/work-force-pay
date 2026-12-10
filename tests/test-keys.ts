/**
 * The keys used by the tests, in one place so the seed that fills the test database and the tests that read it use the SAME master key. They guard synthetic data only, are not secrets, and are
 * never used anywhere else. The seed must not pick up the development key from .env: a company's data key wrapped with it could not be opened by the tests.
 */
export const TEST_FIELD_KEYS = {
  // 32 bytes, base64
  FIELD_MASTER_KEY_V1: "dGVzdC1maWVsZC1tYXN0ZXIta2V5LTAxMjM0NTY3ODk=",
  FIELD_MASTER_KEY_CURRENT: "1",
} as const;
