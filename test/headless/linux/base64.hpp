#pragma once
// BaseChatMesh uses this only to load the built-in group channel.
inline int decode_base64(const unsigned char *src, size_t size, unsigned char *dst) {
  const char *alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  unsigned acc = 0, bits = 0, n = 0;
  for (size_t i = 0; i < size && src[i] != '='; i++) {
    const char *p = strchr(alphabet, src[i]);
    if (!p)
      return 0;
    acc = (acc << 6) | (p - alphabet);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (n >= 32)
        return 0;
      dst[n++] = acc >> bits;
    }
  }
  return n;
}
