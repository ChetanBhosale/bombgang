// Released under the MIT License. See LICENSE for details.

#if BA_PLATFORM_WEB
#include "ballistica/core/platform/web/platform_web.h"

#include <emscripten.h>

#include <list>
#include <string>

#include "ballistica/shared/ballistica.h"

namespace ballistica::core {

PlatformWeb::PlatformWeb() {}

auto PlatformWeb::DoGetDeviceName() -> std::string {
  return "Web Browser";
}

auto PlatformWeb::DoGetDeviceDescription() -> std::string {
  return "Web/WASM";
}

auto PlatformWeb::GetOSVersionString() -> std::string {
  return "1.0";
}

auto PlatformWeb::GetDeviceUUIDInputs() -> std::list<std::string> {
  std::list<std::string> out;
  // In the browser we don't have a stable device ID.
  // Use a placeholder; real implementation can use localStorage.
  out.push_back("web_browser_session");
  return out;
}

auto PlatformWeb::DoHasTouchScreen() -> bool {
  return EM_ASM_INT({
           return (navigator.maxTouchPoints > 0 || 'ontouchstart' in window)
                      ? 1
                      : 0;
         }) != 0;
}

auto PlatformWeb::GetLegacyPlatformName() -> std::string { return "web"; }

auto PlatformWeb::GetLegacySubplatformName() -> std::string { return ""; }

// Phones and tablets get the touch UI with bigger buttons and hit areas.
auto PlatformWeb::IsRunningOnDesktop() -> bool { return !HasTouchScreen(); }

auto PlatformWeb::GetDefaultUIScale() -> UIScale {
  if (!HasTouchScreen()) return UIScale::kLarge;
  int shortest = EM_ASM_INT({ return Math.min(screen.width, screen.height); });
  return shortest < 600 ? UIScale::kSmall : UIScale::kMedium;
}

}  // namespace ballistica::core

#endif  // BA_PLATFORM_WEB
