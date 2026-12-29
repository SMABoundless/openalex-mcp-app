// Imported first by a test that needs the server to have an API key. The key is
// read once, as the server's modules load, so it must be set before they are.
// Node runs each test file in its own process, so no other file sees it.
export const TEST_KEY = "test-key-not-real";
process.env.OPENALEX_API_KEY = TEST_KEY;
