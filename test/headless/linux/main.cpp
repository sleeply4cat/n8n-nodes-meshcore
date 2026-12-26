#ifdef LAB_SENSOR
#include "SensorMesh.h"
struct MyMesh : SensorMesh {
  using SensorMesh::SensorMesh;
  void onSensorDataRead() override {}
  int querySeriesData(uint32_t start, uint32_t end, MinMaxAvg dest[], int cap) override {
    if (!cap || start != 3600 || end != 0)
      return 0;
    dest[0] = {3.9f, 4.1f, 4.0f, 116, 1};
    return 1;
  }
  void handleCommand(uint32_t t, char *cmd, char *reply) {
    SensorMesh::handleCommand(nullptr, t, cmd, reply);
  }
};
#else
#include "MyMesh.h"
#endif
#include <iostream>
#include <sstream>

void output(const char *kind, const uint8_t *data, size_t size) {
  std::cout << kind << " ";
  for (size_t i = 0; i < size; i++)
    printf("%02x", data[i]);
  std::cout << "\n";
}
Bytes decode(const std::string &s, size_t maxlen) {
  if (s.empty() || s.size() % 2 || s.size() > 2 * maxlen ||
      s.find_first_not_of("0123456789abcdefABCDEF") != std::string::npos)
    throw std::runtime_error("invalid frame");
  Bytes b;
  for (size_t i = 0; i < s.size(); i += 2)
    b.push_back(std::stoi(s.substr(i, 2), nullptr, 16));
  return b;
}
SimpleMeshTables tables;
#ifdef LAB_COMPANION
struct Port : BaseSerialInterface {
  bool enabled = false;
  std::deque<Bytes> input;
  void enable() override { enabled = true; }
  void disable() override { enabled = false; }
  bool isEnabled() const override { return enabled; }
  bool isConnected() const override { return enabled; }
  bool isWriteBusy() const override { return false; }
  size_t writeFrame(const uint8_t *b, size_t n) override {
    output("frame", b, n);
    return n;
  }
  size_t checkRecvFrame(uint8_t *b) override {
    if (input.empty())
      return 0;
    const auto n = input.front().size();
    memcpy(b, input.front().data(), n);
    input.pop_front();
    return n;
  }
} port;
DataStore store(LittleFS, rtc_clock);
MyMesh the_mesh(radio_driver, lab_rng, rtc_clock, tables, store);
#else
ArduinoMillis clock_ms;
MyMesh the_mesh(board, radio_driver, clock_ms, lab_rng, rtc_clock, tables);
#endif
int main() {
#ifdef LAB_COMPANION
  store.begin();
#if FIRMWARE_VER_CODE < 14
  the_mesh.begin(false);
#else
  the_mesh.begin();
#endif
  the_mesh.startInterface(port);
#else
  do {
    the_mesh.self_id = radio_new_identity();
  } while (the_mesh.self_id.pub_key[0] == 0 || the_mesh.self_id.pub_key[0] == 255);
  the_mesh.begin(&LittleFS);
#endif
  output("ready", the_mesh.self_id.pub_key, 32);
  std::cout << std::flush;
  for (std::string line; std::getline(std::cin, line);) {
    std::istringstream args(line);
    std::string cmd, value;
    args >> cmd >> value;
    if (cmd == "rx")
      radio_driver.rx.push_back(decode(value, 255));
    else if (cmd == "mv")
      board.mv = std::stoul(value);
#ifdef LAB_COMPANION
    else if (cmd == "serial")
      port.input.push_back(decode(value, MAX_FRAME_SIZE));
#else
    else if (cmd == "advert")
      the_mesh.sendSelfAdvertisement(0, value == "flood");
    else if (cmd == "allow") {
      if (decode(value, 32).size() != 32)
        return 2;
      char command[96], reply[256]{};
      snprintf(command, sizeof(command), "setperm %s 1", value.c_str());
      the_mesh.handleCommand(0, command, reply);
      if (strcmp(reply, "OK")) {
        std::cerr << reply << "\n";
        return 2;
      }
    }
#endif
    else if (cmd == "step") {
      unsigned long n = std::stoul(value);
      if (n > 3600000)
        return 2;
      while (n) {
        const unsigned long dt = std::min(n, 5UL);
        sim_ms += dt;
        n -= dt;
        the_mesh.loop();
        if (radio_driver.isSendComplete() && !radio_driver.tx.empty()) {
          auto &p = radio_driver.tx.front();
          output("tx", p.data(), p.size());
          radio_driver.tx.pop_front();
        }
      }
    } else
      return 2;
    std::cout << "done " << sim_ms << std::endl;
  }
}
