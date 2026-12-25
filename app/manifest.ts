import type { MetadataRoute } from "next";

/** 加到手機主畫面時用的名稱、顏色和圖示。 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "從此有你",
    short_name: "從此有你",
    description: "從決定養貓狗、照顧牠一輩子，到最後好好說再見。用 AI 陪飼主實踐終養不棄養。",
    lang: "zh-Hant",
    start_url: "/me",
    display: "standalone",
    background_color: "#f8f3ea",
    theme_color: "#f8f3ea",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
