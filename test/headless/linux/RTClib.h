#pragma once
#include <ctime>
struct DateTime {
  tm t{};
  DateTime(time_t s) { gmtime_r(&s, &t); }
  int day() { return t.tm_mday; }
  int month() { return t.tm_mon + 1; }
  int year() { return t.tm_year + 1900; }
  int hour() { return t.tm_hour; }
  int minute() { return t.tm_min; }
  int second() { return t.tm_sec; }
};
