#pragma once
#include <cstdint>
#include <cstddef>
#define HEX 16
class Stream {
public:
  virtual ~Stream() = default;
  virtual int available() { return 0; }
  virtual int read() { return -1; }
  virtual int peek() { return -1; }
  virtual void flush() {}
  void printf(const char *text) { print(text); }
  template <class... Args> void printf(const char *fmt, Args... args) {
    char buf[512];
    snprintf(buf, sizeof(buf), fmt, args...);
    print(buf);
  }
  virtual size_t write(uint8_t) { return 1; }
  virtual size_t write(const uint8_t *b, size_t n) {
    for (size_t i = 0; i < n; i++)
      write(b[i]);
    return n;
  }
  size_t write(const char *b) { return write((const uint8_t *)b, strlen(b)); }
  size_t readBytes(uint8_t *b, size_t n) {
    size_t i = 0;
    while (i < n && available())
      b[i++] = read();
    return i;
  }
  size_t readBytes(char *b, size_t n) { return readBytes((uint8_t *)b, n); }
  size_t print(const char *s) { return write(s); }
  size_t print(char *s) { return write(s); }
  size_t print(char c) { return write(c); }
  template <class T> void print(T v, int base = 10) {
    char b[48];
    snprintf(b, sizeof(b), base == 16 ? "%lx" : "%ld", (long)v);
    write(b);
  }
  void println() { write('\n'); }
  template <class T> void println(T v) {
    print(v);
    println();
  }
};
