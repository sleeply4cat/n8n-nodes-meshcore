#pragma once
#include <cstdint>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <algorithm>
#include <map>
#include <memory>
#include <string>
#include <vector>
#include <sys/random.h>
using std::min;
inline long min(long a, int b) { return a < b ? a : b; }
using std::isnan;
using std::max;
inline unsigned long sim_ms = 100;
inline unsigned long millis() { return sim_ms; }
inline void delay(unsigned long n) { sim_ms += n; }
inline void randomSeed(long) {}
inline long random(long lo, long hi) {
  unsigned n;
  if (getrandom(&n, 4, 0) != 4)
    abort();
  return lo + n % (hi - lo);
}
inline long random(long hi) { return random(0, hi); }
template <class T, class A, class B> T constrain(T n, A a, B b) {
  return n < a ? a : n > b ? b : n;
}
inline char *ltoa(long v, char *out, int base) {
  if (base != 10)
    abort();
  sprintf(out, "%ld", v);
  return out;
}
#include "Stream.h"
struct Console : Stream {
  template <class... Args> void printf(const char *, Args...) {}
  template <class... Args> void println(Args...) {}
  void begin(int) {}
};
inline Console Serial;
using Bytes = std::vector<uint8_t>;
class File : public Stream {
  std::shared_ptr<Bytes> data;
  size_t pos = 0;

public:
  File() = default;
  File openNextFile() { return {}; }
  bool isDirectory() { return false; }
  const char *name() { return ""; }
  File(std::shared_ptr<Bytes> d, bool append) : data(d), pos(append ? d->size() : 0) {}
  operator bool() const { return bool(data); }
  int available() override { return data && pos < data->size() ? data->size() - pos : 0; }
  int read() override { return available() ? (*data)[pos++] : -1; }
  size_t read(uint8_t *b, size_t n) { return readBytes(b, n); }
  size_t write(uint8_t b) override { return write(&b, 1); }
  size_t write(const uint8_t *b, size_t n) override {
    if (!data)
      return 0;
    if (pos + n > data->size())
      data->resize(pos + n);
    memcpy(data->data() + pos, b, n);
    pos += n;
    return n;
  }
  using Stream::write;
  bool seek(size_t offset) {
    pos = offset;
    return true;
  }
  size_t size() const { return data ? data->size() : 0; }
  void close() { data.reset(); }
};
struct FSInfo {
  size_t usedBytes = 0, totalBytes = 1048576;
};
class LabFS {
  std::map<std::string, std::shared_ptr<Bytes>> files;

public:
  void info(FSInfo &i) {
    i.usedBytes = 0;
    for (auto &f : files)
      i.usedBytes += f.second->size();
  }
  void mkdir(const char *) {}
  bool exists(const char *name) { return files.count(name); }
  bool remove(const char *name) { return files.erase(name); }
  bool format() {
    files.clear();
    return true;
  }
  File open(const char *name, const char *mode = "r", bool = false) {
    if (*mode == 'r' && !exists(name))
      return {};
    auto &data = files[name];
    if (!data || *mode == 'w')
      data = std::make_shared<Bytes>();
    return File(data, *mode == 'a');
  }
};
constexpr double PI = 3.141592653589793;
