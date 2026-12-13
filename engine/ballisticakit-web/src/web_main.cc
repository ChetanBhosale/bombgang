// Web/Emscripten entry point for ballistica engine.

#include <Python.h>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <GLES3/gl3.h>

#include <cstdio>
#include <string>

#include "ballistica/shared/ballistica.h"
#include "ballistica/core/core.h"
#include "ballistica/core/support/core_config.h"
#include "ballistica/core/platform/platform.h"
#include "ballistica/classic/support/classic_app_mode.h"
#include "ballistica/scene_v1/connection/connection_set.h"
#include "ballistica/base/base.h"
#include "ballistica/base/graphics/graphics.h"
#include "ballistica/base/graphics/graphics_server.h"
#include "ballistica/base/graphics/support/screen_messages.h"
#include "ballistica/base/input/input.h"
#include "ballistica/base/input/device/joystick_input.h"
#include "ballistica/base/logic/logic.h"
#include "ballistica/base/assets/assets.h"
#include "ballistica/base/assets/assets_server.h"
#include "ballistica/base/audio/audio.h"
#include "ballistica/base/audio/audio_server.h"
#include "ballistica/base/dynamics/bg/bg_dynamics_server.h"
#include "ballistica/shared/foundation/event_loop.h"
#include "ballistica/shared/generic/utils.h"
#include "ballistica/shared/math/vector3f.h"
#include "ballistica/shared/networking/sockaddr.h"
#include "ballistica/base/app_mode/app_mode.h"

#include "ballistica/core/platform/support/min_sdl.h"

#include "app_adapter_web.h"

// CSS size maps pointer positions; buffer size is what the game draws at.
static int g_canvas_w = 1, g_canvas_h = 1;
static int g_buffer_w = 1, g_buffer_h = 1;

// ---- Web Gamepad QR URL storage ----
static std::string g_gamepad_url;

// ---- Input callbacks ----

static EM_BOOL OnMouseDown(int type, const EmscriptenMouseEvent* e, void*) {
  using namespace ballistica::base;
  if (!g_base) return EM_FALSE;
  float x = static_cast<float>(e->targetX) / g_canvas_w;
  float y = 1.0f - static_cast<float>(e->targetY) / g_canvas_h;
  int button = (e->button == 0) ? 1 : (e->button == 2) ? 3 : e->button + 1;
  g_base->input->PushMouseDownEvent(button, {x, y});
  return EM_TRUE;
}

static EM_BOOL OnMouseUp(int type, const EmscriptenMouseEvent* e, void*) {
  using namespace ballistica::base;
  if (!g_base) return EM_FALSE;
  float x = static_cast<float>(e->targetX) / g_canvas_w;
  float y = 1.0f - static_cast<float>(e->targetY) / g_canvas_h;
  int button = (e->button == 0) ? 1 : (e->button == 2) ? 3 : e->button + 1;
  g_base->input->PushMouseUpEvent(button, {x, y});
  return EM_TRUE;
}

static EM_BOOL OnMouseMove(int type, const EmscriptenMouseEvent* e, void*) {
  using namespace ballistica::base;
  if (!g_base) return EM_FALSE;
  float x = static_cast<float>(e->targetX) / g_canvas_w;
  float y = 1.0f - static_cast<float>(e->targetY) / g_canvas_h;
  g_base->input->PushMouseMotionEvent({x, y});
  return EM_TRUE;
}

// Each finger is its own touch, so the joystick and buttons work together.
static EM_BOOL OnTouch(int type, const EmscriptenTouchEvent* e, void*) {
  using namespace ballistica;
  using namespace ballistica::base;
  if (!g_base || !g_base->logic || !g_base->logic->event_loop()) return EM_TRUE;
  TouchEvent::Type t;
  switch (type) {
    case EMSCRIPTEN_EVENT_TOUCHSTART: t = TouchEvent::Type::kDown; break;
    case EMSCRIPTEN_EVENT_TOUCHMOVE: t = TouchEvent::Type::kMoved; break;
    case EMSCRIPTEN_EVENT_TOUCHEND: t = TouchEvent::Type::kUp; break;
    default: t = TouchEvent::Type::kCanceled; break;
  }
  for (int i = 0; i < e->numTouches; ++i) {
    const EmscriptenTouchPoint& p = e->touches[i];
    if (!p.isChanged) continue;
    TouchEvent te;
    te.type = t;
    te.touch = reinterpret_cast<void*>(static_cast<intptr_t>(p.identifier) + 1);
    te.x = static_cast<float>(p.targetX) / g_canvas_w;
    te.y = 1.0f - static_cast<float>(p.targetY) / g_canvas_h;
    g_base->input->PushTouchEvent(te);
  }
  return EM_TRUE;
}

static EM_BOOL OnWheel(int type, const EmscriptenWheelEvent* e, void*) {
  using namespace ballistica::base;
  if (!g_base) return EM_FALSE;
  g_base->input->PushMouseScrollEvent(
      {static_cast<float>(e->deltaX) * -0.01f,
       static_cast<float>(e->deltaY) * -0.01f});
  return EM_TRUE;
}

// Map browser 'code' field to SDL_Keycode (layout-independent).
static SDL_Keycode BrowserKeyToSDL(const EmscriptenKeyboardEvent* e) {
  const char* code = e->code;

  #define SC(scan) static_cast<SDL_Keycode>(scan | (1 << 30))

  // Letters: "KeyA".."KeyZ" → 'a'..'z'
  if (code[0] == 'K' && code[1] == 'e' && code[2] == 'y'
      && code[3] >= 'A' && code[3] <= 'Z' && code[4] == '\0') {
    return static_cast<SDL_Keycode>(code[3] + 32);  // to lowercase
  }

  // Digits: "Digit0".."Digit9" → '0'..'9'
  if (strncmp(code, "Digit", 5) == 0 && code[5] >= '0' && code[5] <= '9'
      && code[6] == '\0') {
    return static_cast<SDL_Keycode>(code[5]);
  }

  // Numpad digits.
  if (strncmp(code, "Numpad", 6) == 0 && code[6] >= '0' && code[6] <= '9'
      && code[7] == '\0') {
    return SC(98 + (code[6] - '0'));  // SDL_SCANCODE_KP_0=98
  }

  // Function keys: "F1".."F12"
  if (code[0] == 'F' && code[1] >= '1' && code[1] <= '9') {
    int fnum = atoi(code + 1);
    if (fnum >= 1 && fnum <= 12) return SC(57 + fnum);
  }

  // Arrows.
  if (strcmp(code, "ArrowUp") == 0) return SC(82);
  if (strcmp(code, "ArrowDown") == 0) return SC(81);
  if (strcmp(code, "ArrowLeft") == 0) return SC(80);
  if (strcmp(code, "ArrowRight") == 0) return SC(79);

  // Common keys.
  if (strcmp(code, "Space") == 0) return SDLK_SPACE;
  if (strcmp(code, "Enter") == 0) return SDLK_RETURN;
  if (strcmp(code, "NumpadEnter") == 0) return SC(88);
  if (strcmp(code, "Escape") == 0) return SDLK_ESCAPE;
  if (strcmp(code, "Backspace") == 0) return SDLK_BACKSPACE;
  if (strcmp(code, "Tab") == 0) return SDLK_TAB;
  if (strcmp(code, "Delete") == 0) return SC(76);
  if (strcmp(code, "Insert") == 0) return SC(73);
  if (strcmp(code, "Home") == 0) return SC(74);
  if (strcmp(code, "End") == 0) return SC(77);
  if (strcmp(code, "PageUp") == 0) return SC(75);
  if (strcmp(code, "PageDown") == 0) return SC(78);

  // Punctuation/symbols.
  if (strcmp(code, "Minus") == 0) return SDLK_MINUS;
  if (strcmp(code, "Equal") == 0) return static_cast<SDL_Keycode>('=');
  if (strcmp(code, "BracketLeft") == 0) return static_cast<SDL_Keycode>('[');
  if (strcmp(code, "BracketRight") == 0) return static_cast<SDL_Keycode>(']');
  if (strcmp(code, "Backslash") == 0) return static_cast<SDL_Keycode>('\\');
  if (strcmp(code, "Semicolon") == 0) return static_cast<SDL_Keycode>(';');
  if (strcmp(code, "Quote") == 0) return SDLK_QUOTE;
  if (strcmp(code, "Backquote") == 0) return static_cast<SDL_Keycode>('`');
  if (strcmp(code, "Comma") == 0) return SDLK_COMMA;
  if (strcmp(code, "Period") == 0) return SDLK_PERIOD;
  if (strcmp(code, "Slash") == 0) return SDLK_SLASH;

  // Modifiers.
  if (strcmp(code, "ShiftLeft") == 0) return SC(225);
  if (strcmp(code, "ShiftRight") == 0) return SC(229);
  if (strcmp(code, "ControlLeft") == 0) return SC(224);
  if (strcmp(code, "ControlRight") == 0) return SC(228);
  if (strcmp(code, "AltLeft") == 0) return SC(226);
  if (strcmp(code, "AltRight") == 0) return SC(230);
  if (strcmp(code, "MetaLeft") == 0) return SC(227);
  if (strcmp(code, "MetaRight") == 0) return SC(231);
  if (strcmp(code, "CapsLock") == 0) return SC(57);

  #undef SC

  return SDLK_UNKNOWN;
}

static bool IsSingleCodePoint(const char* s) {
  if (!s || !s[0]) return false;
  int n = 0;
  for (const unsigned char* p = reinterpret_cast<const unsigned char*>(s); *p;
       ++p) {
    if ((*p & 0xC0) != 0x80) ++n;
  }
  return n == 1;
}

// Keys typed into a text box on the page (like the name popup) stay with the page.
static bool PageInputFocused() {
  return EM_ASM_INT({
    var a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') ? 1 : 0;
  }) != 0;
}

static EM_BOOL OnKeyDown(int type, const EmscriptenKeyboardEvent* e, void*) {
  using namespace ballistica::base;
  if (!g_base) return EM_FALSE;
  if (PageInputFocused()) return EM_FALSE;
  SDL_Keycode sym = BrowserKeyToSDL(e);
  if (sym == SDLK_UNKNOWN) return EM_FALSE;
  SDL_Keysym keysym{};
  keysym.sym = sym;
  g_base->input->PushKeyPressEvent(keysym);

  // Shortcuts (paste, reload) stay with the browser.
  if (e->ctrlKey || e->metaKey) return EM_FALSE;

  // Text boxes take characters, not key presses; a printable key is one
  // code point in 'key' (names like "Enter" are longer).
  if (!e->altKey && IsSingleCodePoint(e->key)) {
    g_base->input->PushTextInputEvent(e->key);
  }
  return EM_TRUE;
}

static EM_BOOL OnKeyUp(int type, const EmscriptenKeyboardEvent* e, void*) {
  using namespace ballistica::base;
  if (!g_base) return EM_FALSE;
  if (PageInputFocused()) return EM_FALSE;
  SDL_Keycode sym = BrowserKeyToSDL(e);
  if (sym == SDLK_UNKNOWN) return EM_FALSE;
  SDL_Keysym keysym{};
  keysym.sym = sym;
  g_base->input->PushKeyReleaseEvent(keysym);
  return EM_TRUE;
}

// ---- Persistent storage via IDBFS ----
static const char* kPersistDir = "/home/web_user/.ballisticakit";
static bool g_idbfs_synced = false;
static int g_sync_counter = 0;

static void SyncFS() {
  // Flush virtual FS to IndexedDB.
  EM_ASM(
    FS.syncfs(false, function(err) {
      if (err) console.warn('[web] syncfs error:', err);
    });
  );
}

// ---- IDBFS ready callback ----
static bool g_idbfs_ready = false;

// ---- Web Gamepad support (PeerJS remotes) ----
static const int kMaxWebGamepads = 8;

struct WebGamepadClient {
  bool in_use{};
  ballistica::base::JoystickInput* joystick{};
  std::string name;
};
static WebGamepadClient g_web_gamepads[kMaxWebGamepads]{};

extern "C" {

// The name a guest player shows in game, chosen on the page.
EMSCRIPTEN_KEEPALIVE void web_set_player_name(const char* name) {
  if (ballistica::core::g_core && name && *name) {
    ballistica::core::g_core->platform->SetDeviceName(name);
  }
}

// The page learned the host is gone; leave the match without waiting for it.
EMSCRIPTEN_KEEPALIVE void web_drop_host_connection() {
  if (!ballistica::base::g_base) {
    return;
  }
  if (auto* appmode = ballistica::classic::ClassicAppMode::GetActive()) {
    appmode->connections()->PushDropHostConnectionCall();
  }
}

// Pasted text from the page goes to the focused text box.
EMSCRIPTEN_KEEPALIVE void web_text_input(const char* text) {
  if (ballistica::base::g_base && text) {
    ballistica::base::g_base->input->PushTextInputEvent(text);
  }
}

// Hidden tabs get no animation frames, which would freeze a hosted match.
// While hidden the loop runs on postMessage timing (not throttled) at about
// 60 ticks a second.
static bool g_background = false;
static double g_last_bg_tick_ms = 0.0;
EMSCRIPTEN_KEEPALIVE void web_set_background(int on) {
  g_background = on != 0;
  if (g_background) {
    emscripten_set_main_loop_timing(EM_TIMING_SETIMMEDIATE, 0);
  } else {
    emscripten_set_main_loop_timing(EM_TIMING_RAF, 1);
  }
  // A pending animation frame never fires in a hidden tab; restarting the
  // loop drops it and schedules the next tick with the new timing.
  emscripten_pause_main_loop();
  emscripten_resume_main_loop();
}

EMSCRIPTEN_KEEPALIVE void web_on_idbfs_ready() {
  // Remove stale gamepad URL from previous session.
  remove("/home/web_user/.ballisticakit/gamepad_url.txt");
  g_idbfs_ready = true;
  printf("[web] IDBFS ready.\n");
}

EMSCRIPTEN_KEEPALIVE int web_gamepad_connect(const char* name) {
  using namespace ballistica;
  using namespace ballistica::base;
  if (!g_base) return -1;

  // Find free slot.
  int slot = -1;
  for (int i = 0; i < kMaxWebGamepads; i++) {
    if (!g_web_gamepads[i].in_use) { slot = i; break; }
  }
  if (slot == -1) {
    printf("[web] No free gamepad slots.\n");
    return -1;
  }

  std::string sname = Utils::GetValidUTF8(name, "wgc");
  std::string dev_name = "Web Gamepad: " + sname;
  printf("[web] Gamepad connected: %s (slot %d)\n", dev_name.c_str(), slot);

  auto* js = Object::NewDeferred<JoystickInput>(
      -1,        // not an SDL joystick
      dev_name,  // device name
      false,     // don't allow configuring
      true);     // calibrate (v2-style)
  js->set_is_remote_app(true);

  if (Utils::UTF8StringLength(sname.c_str()) <= 10) {
    js->set_custom_default_player_name(sname);
  }

  g_web_gamepads[slot].in_use = true;
  g_web_gamepads[slot].joystick = js;
  g_web_gamepads[slot].name = sname;
  g_base->input->PushAddInputDeviceCall(js, false);

  // Show connection message.
  std::string msg =
      g_base->assets->GetResourceString("controllerConnectedText");
  Utils::StringReplaceOne(&msg, "${CONTROLLER}", sname);
  g_base->logic->event_loop()->PushCall([msg] {
    g_base->graphics->screenmessages->AddScreenMessage(
        msg, false, ballistica::Vector3f(1, 1, 1));
  });
  g_base->logic->event_loop()->PushCall([] {
    if (g_base->assets->asset_loads_allowed()) {
      g_base->audio->SafePlaySysSound(base::SysSoundID::kGunCock);
    }
  });

  return slot;
}

EMSCRIPTEN_KEEPALIVE void web_gamepad_disconnect(int slot) {
  using namespace ballistica::base;
  if (slot < 0 || slot >= kMaxWebGamepads) return;
  auto& client = g_web_gamepads[slot];
  if (!client.in_use || !client.joystick) return;

  printf("[web] Gamepad disconnected: slot %d\n", slot);

  std::string msg =
      g_base->assets->GetResourceString("controllerDisconnectedText");
  ballistica::Utils::StringReplaceOne(&msg, "${CONTROLLER}", client.name);
  g_base->logic->event_loop()->PushCall([msg] {
    g_base->graphics->screenmessages->AddScreenMessage(
        msg, false, ballistica::Vector3f(1, 1, 1));
  });
  g_base->logic->event_loop()->PushCall(
      [] { g_base->audio->SafePlaySysSound(SysSoundID::kCorkPop); });

  g_base->input->PushRemoveInputDeviceCall(client.joystick, false);
  client.joystick = nullptr;
  client.in_use = false;
}

EMSCRIPTEN_KEEPALIVE void web_gamepad_button(int slot, int button, int pressed) {
  using namespace ballistica::base;
  if (slot < 0 || slot >= kMaxWebGamepads) return;
  auto& client = g_web_gamepads[slot];
  if (!client.in_use || !client.joystick) return;

  SDL_Event e{};
  e.type = pressed ? SDL_JOYBUTTONDOWN : SDL_JOYBUTTONUP;
  e.jbutton.button = static_cast<uint8_t>(button);
  g_base->input->PushJoystickEvent(e, client.joystick);
}

EMSCRIPTEN_KEEPALIVE void web_gamepad_axis(int slot, int axis, float value) {
  using namespace ballistica::base;
  if (slot < 0 || slot >= kMaxWebGamepads) return;
  auto& client = g_web_gamepads[slot];
  if (!client.in_use || !client.joystick) return;

  SDL_Event e{};
  e.type = SDL_JOYAXISMOTION;
  e.jaxis.axis = static_cast<uint8_t>(axis);
  e.jaxis.value = static_cast<int16_t>(32767.0f * value);
  g_base->input->PushJoystickEvent(e, client.joystick);
}

EMSCRIPTEN_KEEPALIVE void web_set_qr_url(const char* url) {
  g_gamepad_url = url;
  printf("[web] Gamepad URL set: %s\n", url);

  // Write URL to a file so Python can read it.
  FILE* f = fopen("/home/web_user/.ballisticakit/gamepad_url.txt", "w");
  if (f) {
    fputs(url, f);
    fclose(f);
  }

}

EMSCRIPTEN_KEEPALIVE const char* web_get_gamepad_url() {
  return g_gamepad_url.c_str();
}

// Run JavaScript code and return string result.
// Result is stored in a static buffer.
static char g_js_result[4096];
EMSCRIPTEN_KEEPALIVE const char* web_js_eval(const char* code) {
  char* result = (char*)EM_ASM_PTR({
    var code = UTF8ToString($0);
    var result = "";
    try { result = String(eval(code)); } catch(e) { result = ""; }
    var len = lengthBytesUTF8(result) + 1;
    var buf = _malloc(len);
    stringToUTF8(result, buf, len);
    return buf;
  }, code);
  if (result) {
    strncpy(g_js_result, result, sizeof(g_js_result) - 1);
    g_js_result[sizeof(g_js_result) - 1] = 0;
    free(result);
  } else {
    g_js_result[0] = 0;
  }
  return g_js_result;
}

EMSCRIPTEN_KEEPALIVE void web_js_run(const char* code) {
  EM_ASM({
    var code = UTF8ToString($0);
    try { eval(code); } catch(e) { console.warn('[js]', e); }
  }, code);
}

// Runs Python code in the logic thread; used by the page for room links.
EMSCRIPTEN_KEEPALIVE void web_py_exec(const char* code) {
  using namespace ballistica::base;
  if (!g_base || !code) return;
  std::string src(code);
  g_base->logic->event_loop()->PushCall([src] {
    PyGILState_STATE st = PyGILState_Ensure();
    if (PyRun_SimpleString(src.c_str()) != 0) {
      printf("[web_py_exec] error\n");
    }
    PyGILState_Release(st);
  });
}

// ---- WebSocket networking for multiplayer ----
EMSCRIPTEN_KEEPALIVE void web_net_incoming(const uint8_t* data, int len,
                                            int port) {
  // Called from JS when a P2P/WebSocket message arrives. Each remote peer
  // gets its own loopback port so the engine sees one address per player.
  using namespace ballistica::base;
  if (!g_base || len <= 0) return;

  std::vector<uint8_t> msg(data, data + len);
  ballistica::SockAddr addr("127.0.0.1", port);
  g_base->logic->event_loop()->PushCall([msg, addr] {
    g_base->app_mode()->HandleIncomingUDPPacket(msg, addr);
  });
}

} // extern "C"

// Called from C++ Networking::SendTo on web — forwards to JS P2P/WebSocket.
extern "C" void ballistica_web_net_send(const uint8_t* data, int len,
                                        int port) {
  EM_ASM({
    if (window._wsNetSend) {
      // Copy from WASM heap inside EM_ASM where HEAPU8 is available.
      var copy = HEAPU8.slice($0, $0 + $1);
      window._wsNetSend(copy, $2);
    }
  }, data, len, port);
}

// ---- Global state ----
static bool g_engine_started = false;
static bool g_init_config_passed = false;
static bool g_has_graphics = false;
static bool g_screen_set = false;
static int g_frame_count = 0;

// ---- Main loop callback ----
static void MainLoopCallback() {
  using namespace ballistica::base;

  // Wait for IDBFS to sync before starting engine.
  if (!g_idbfs_ready) return;


  if (!g_engine_started) {
    ballistica::core::CoreConfig config;
    bool done = ballistica::MonolithicMainIncremental(
        g_init_config_passed ? nullptr : &config);
    g_init_config_passed = true;
    if (done) {
      g_engine_started = true;
      printf("[web] Engine init complete!\n");
    }
    return;
  }

  if (g_background) {
    double now = emscripten_get_now();
    if (now - g_last_bg_tick_ms < 16.0) return;
    g_last_bg_tick_ms = now;
  }

  g_frame_count++;

  // 1. Process pending main-thread runnables.
  auto* adapter = AppAdapterWeb::Get(g_base);
  if (adapter) {
    adapter->ProcessMainRunnables();
  }

  // 2. Follow the canvas size, so rotating a phone or resizing the window
  // redraws at the new size instead of in a corner.
  if (g_has_graphics) {
    double css_w, css_h;
    emscripten_get_element_css_size("#canvas", &css_w, &css_h);
    int bw, bh;
    emscripten_get_canvas_element_size("#canvas", &bw, &bh);
    if (css_w > 1 && css_h > 1) {
      g_canvas_w = static_cast<int>(css_w);
      g_canvas_h = static_cast<int>(css_h);
    }
    if (bw > 1 && bh > 1 && (!g_screen_set || bw != g_buffer_w || bh != g_buffer_h)) {
      bool first = !g_screen_set;
      g_screen_set = true;
      g_buffer_w = bw;
      g_buffer_h = bh;
      printf("[web] Screen: %d x %d\n", bw, bh);
      g_base->graphics->SetScreenResolution(static_cast<float>(bw),
                                            static_cast<float>(bh));
      if (first) g_base->Reset();
    }
  }

  // 3. Tick logic event loop.
  if (auto* logic_loop = g_base->logic->event_loop()) {
    logic_loop->RunSingleCycle();
  }

  // 4. Tick assets event loop.
  if (auto* assets_loop = g_base->assets_server->event_loop()) {
    assets_loop->RunSingleCycle();
  }

  // 5. Tick audio event loop.
  if (auto* audio_loop = g_base->audio_server->event_loop()) {
    audio_loop->RunSingleCycle();
  }

  // 6. Tick bg-dynamics event loop (particles, chunks, tendrils).
  if (auto* bgd_loop = g_base->bg_dynamics_server->event_loop()) {
    bgd_loop->RunSingleCycle();
  }

  // 7. Periodically sync save data to IndexedDB (~every 5 seconds).
  g_sync_counter++;
  if (g_sync_counter >= 300) {
    g_sync_counter = 0;
    SyncFS();
  }

  // Draw + render.
  if (g_has_graphics && g_screen_set && adapter) {
    try {
      g_base->logic->Draw();
      adapter->TryRender();
    } catch (const std::exception& e) {
      if (g_frame_count <= 5) {
        printf("[web] Render error: %s\n", e.what());
      }
    } catch (...) {}
  }

}

// ---- Entry point ----
int main(int argc, char* argv[]) {
  printf("=== Ballistica Web Build ===\n");

  // Mount IDBFS for persistent save data and wait for sync before starting.
  EM_ASM(
    FS.mkdir('/home/web_user/.ballisticakit');
    FS.mount(IDBFS, {}, '/home/web_user/.ballisticakit');
    FS.syncfs(true, function(err) {
      if (err) {
        console.warn('[web] IDBFS initial sync error:', err);
      } else {
        console.log('[web] Save data loaded from IndexedDB.');
      }
      // Signal C++ that sync is done.
      Module._web_on_idbfs_ready();
    });
  );
  printf("[web] IDBFS mounted, waiting for sync...\n");

  EmscriptenWebGLContextAttributes attrs;
  emscripten_webgl_init_context_attributes(&attrs);
  attrs.majorVersion = 2;
  attrs.minorVersion = 0;
  attrs.alpha = 0;
  attrs.depth = 1;
  attrs.stencil = 0;
  attrs.antialias = 1;
  attrs.premultipliedAlpha = 0;
  attrs.preserveDrawingBuffer = 1;

  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE ctx =
      emscripten_webgl_create_context("#canvas", &attrs);
  if (ctx <= 0) {
    printf("WARNING: Failed to create WebGL2 context: %d (no canvas?)\n", ctx);
    g_has_graphics = false;
  } else {
    emscripten_webgl_make_context_current(ctx);
    g_has_graphics = true;
    printf("[web] WebGL2 context created.\n");
  }

  // Register input callbacks.
  emscripten_set_mousedown_callback("#canvas", nullptr, EM_TRUE, OnMouseDown);
  emscripten_set_mouseup_callback("#canvas", nullptr, EM_TRUE, OnMouseUp);
  emscripten_set_mousemove_callback("#canvas", nullptr, EM_TRUE, OnMouseMove);
  emscripten_set_wheel_callback("#canvas", nullptr, EM_TRUE, OnWheel);
  emscripten_set_touchstart_callback("#canvas", nullptr, EM_TRUE, OnTouch);
  emscripten_set_touchmove_callback("#canvas", nullptr, EM_TRUE, OnTouch);
  emscripten_set_touchend_callback("#canvas", nullptr, EM_TRUE, OnTouch);
  emscripten_set_touchcancel_callback("#canvas", nullptr, EM_TRUE, OnTouch);
  emscripten_set_keydown_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT, nullptr, EM_TRUE, OnKeyDown);
  emscripten_set_keyup_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT, nullptr, EM_TRUE, OnKeyUp);

  int fps = g_has_graphics ? 0 : 60;
  emscripten_set_main_loop(MainLoopCallback, fps, 1);
  return 0;
}
