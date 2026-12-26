#pragma once
#include <Arduino.h>
class CayenneLPP {
  Bytes data;
  size_t cap;
  int add(uint8_t ch, uint8_t type, int value) {
    if (data.size() + 4 > cap)
      return 0;
    data.insert(data.end(), {ch, type, uint8_t(value >> 8), uint8_t(value)});
    return data.size();
  }

public:
  CayenneLPP(size_t n) : cap(n) {}
  void reset() { data.clear(); }
  uint8_t *getBuffer() { return data.data(); }
  uint8_t getSize() { return data.size(); }
  int addTemperature(uint8_t c, float f) { return add(c, 103, lround(f * 10)); }
  int addVoltage(uint8_t c, float f) { return add(c, 116, lround(f * 100)); }
};
#ifdef LAB_SENSOR
constexpr int LPP_VOLTAGE = 116, LPP_CURRENT = 117, LPP_POWER = 128, LPP_TEMPERATURE = 103,
              LPP_RELATIVE_HUMIDITY = 104, LPP_BAROMETRIC_PRESSURE = 115, LPP_ALTITUDE = 121;
#endif
