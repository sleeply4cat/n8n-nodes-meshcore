## 0.10.0

- Bundle meshcore.js 1.15.1 and test the packed nodes on n8n 2.50.20 and 3.7.6.
- Include a Linux firmware harness and acceptance criteria for 98 operations and 20 events across MeshCore 1.16.0–1.19.0.

- Reject channel indices outside the byte range, malformed names and secrets, and invalid PINs before writing to a device.
- Match ACKs received in the same TCP read as SENT and reset the route before a flood-only retry sequence.
- Exclude queued messages from new reply waits. A second simultaneous wait for the same sender prefix now fails explicitly.
- Verify imported adverts and check the address book after import. A discarded advert can now produce an error after the device accepts the command.

- Add incremental contact pages, multi-byte routes, trace tag and auth, and all 17 Await Event codes.
- Separate room author bytes from message text. Support explicit CLI commands on protocol 14+ and reject unsupported ACK modes.
- Support transport codes and paths in offline encoders, optional binary and sensor history decoding, and neighbour request timeouts.
- Clean up signing listeners and preserve the contact name and coordinates when writing a short route.
- Resolve contact path changes on acknowledgement and support the documented empty zero-hop path.
- Respect the configured binary request timeout and send the reserved bytes in Sensor history queries.
- Add optional storage counters to Get Battery Voltage without changing its default output.
- Match binary replies by the tag from SENT even when unrelated pushes arrive first.
- Handle failed login immediately and decode role, timestamp and firmware level on success.
- Add Binary Response and Telemetry Push events, repeater subscription actions and optional renewal.
- Add local companion CLI, ACL lookup for this companion, named status flags and explicit flood scope controls.
- Test managed subscriptions and local CLI on n8n 2.50.20 and 3.7.6 with an isolated companion and optional mux.
