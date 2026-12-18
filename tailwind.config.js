/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./docs/**/*.html", "./server/site.js"],
  theme: {
    extend: {
      // Steam store palette
      colors: {
        steam: {
          header: "#171a21",
          bg: "#1b2838",
          panel: "#2a475e",
          // Softer than Steam's own #c7d5e0 / white, which glare on the dark background.
          ink: "#dce4eb", // headings and titles
          text: "#aebbc7", // body text
          muted: "#8f98a0",
          link: "#66c0f4",
          buy: "#5c7e10",
        },
      },
    },
  },
  plugins: [],
};
