// Imported first by a test that expects the server to have no API key, so that
// one set in the developer's shell changes nothing. See with-key.ts.
delete process.env.OPENALEX_API_KEY;
