import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  imports: false,
  manifest: {
    name: "Raw Capture",
    description:
      "Saytın məzmunu, kodu, resursları və şəbəkə trafiki üçün inventar və dərin toplama.",
    minimum_chrome_version: "125",
    permissions: [
      "activeTab",
      "pageCapture",
      "scripting",
      "storage",
      "webRequest",
      "webNavigation",
      "debugger",
    ],
    optional_host_permissions: ["http://*/*", "https://*/*"],
    content_security_policy: {
      extension_pages:
        "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
    action: { default_title: "Raw Capture" },
  },
});
