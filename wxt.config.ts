import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  imports: false,
  manifest: {
    name: "Raw Capture",
    description:
      "Yerində müşahidə olunan sayt quruluşu, resurslar və şəbəkə inventarı.",
    minimum_chrome_version: "120",
    permissions: [
      "activeTab",
      "scripting",
      "storage",
      "webRequest",
      "webNavigation",
    ],
    optional_host_permissions: ["http://*/*", "https://*/*"],
    action: { default_title: "Raw Capture" },
  },
});
