# Manual radio checks

These scripts address real devices. Some transmit, consume messages, reboot or
change settings. Review the selected script, its destination and its defaults
before running it. Do not run this directory as a batch.

Use a confirmed multiplexer if the companion is shared. A connection directly to
the WiFi firmware can disconnect the current client. A multiplexer shares access
but does not prevent writes or radio transmissions.

The automated checks use a fake companion on container loopback. Run
`npm run test:integration` from the package root for those checks.
