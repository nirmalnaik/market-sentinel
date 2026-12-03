// SDK 1.32.2 references the global fetch header type; Node exposes fetch but
// @types/node does not declare this alias. Keep Node-only libs, using its types.
type HeadersInit = NonNullable<RequestInit['headers']>;
