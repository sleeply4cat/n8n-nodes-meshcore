// Node's default test discovery includes every .mjs below test/. Never let it
// open a real TCP session, consume messages or send anything over the air.
if (process.env.NODE_TEST_CONTEXT) process.exit(0);
