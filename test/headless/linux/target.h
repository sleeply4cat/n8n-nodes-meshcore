#pragma once
#include <Mesh.h>
#include <helpers/SensorManager.h>
#include <deque>
struct Clock : mesh::RTCClock {
  uint32_t epoch = 1798000000;
  uint32_t getCurrentTime() override { return epoch + millis() / 1000; }
  void setCurrentTime(uint32_t t) override { epoch = t - millis() / 1000; }
};
struct Board : mesh::MainBoard {
  uint16_t mv = 4000;
  uint16_t getBattMilliVolts() override { return mv; }
  const char *getManufacturerName() const override { return "Linux lab"; }
  uint8_t getStartupReason() const override { return 0; }
  void reboot() override { printf("reboot requested\n"); }
  template <class T> void attachDynamicPrefs(T &&) {}
  void setInhibitSleep(bool) {}
};
struct RadioDriver : mesh::Radio {
  std::deque<Bytes> rx, tx;
  uint32_t sent = 0, received = 0, until = 0;
  int recvRaw(uint8_t *dst, int cap) override {
    if (rx.empty())
      return 0;
    auto &p = rx.front();
    if (p.size() > size_t(cap))
      abort();
    int n = p.size();
    memcpy(dst, p.data(), n);
    rx.pop_front();
    ++received;
    return n;
  }
  uint32_t getEstAirtimeFor(int n) override { return n + 10; }
  float packetScore(float, int) override { return 1; }
  bool startSendRaw(const uint8_t *p, int n) override {
    until = millis() + getEstAirtimeFor(n);
    tx.emplace_back(p, p + n);
    ++sent;
    return true;
  }
  bool isSendComplete() override { return millis() >= until; }
  void onSendFinished() override {}
  bool isInRecvMode() const override { return millis() >= until; }
  void setParams(float, float, int, int) {}
  void setTxPower(int) {}
  bool boosted = false;
  bool setRxBoostedGainMode(bool v) {
    boosted = v;
    return true;
  }
  bool getRxBoostedGainMode() { return boosted; }
  uint32_t getPacketsRecv() { return received; }
  uint32_t getPacketsSent() { return sent; }
  uint32_t getPacketsRecvErrors() { return 0; }
  void resetStats() { sent = received = 0; }
  template <class... T> void configSideDetectors(T...) {}
};
struct LabRandom : mesh::RNG {
  void random(uint8_t *p, size_t n) override {
    if (getrandom(p, n, 0) != (ssize_t)n)
      abort();
  }
};
inline LabRandom lab_rng;
inline RadioDriver radio_driver;
inline Board board;
struct LabSensors : SensorManager {
  std::string setting = "0";
  int getNumSettings() const override { return 1; }
  const char *getSettingName(int) const override { return "lab"; }
  const char *getSettingValue(int) const override { return setting.c_str(); }
  bool setSettingValue(const char *name, const char *value) override {
    if (strcmp(name, "lab"))
      return false;
    setting = value;
    return true;
  }
};
inline LabSensors sensors;
inline Clock rtc_clock;
inline mesh::LocalIdentity radio_new_identity() { return mesh::LocalIdentity(&lab_rng); }
