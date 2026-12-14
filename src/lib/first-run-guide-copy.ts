export const FIRST_RUN_GUIDE_CARDS = [
  {
    title: "Bring goods in",
    location: "Stock page → Receive goods",
    paragraphs: [
      "When a client delivers stock, tap Receive goods on the Stock page. Choose the client, the product and the quantity, then save.",
      "New client or product? Add it right there. A new client always starts with its first product.",
    ],
  },
  {
    title: "Send goods out and close the day",
    location: "Dispatch tab · Home → Close day",
    paragraphs: [
      "Use Dispatch (the big button in the middle) when riders take goods. Choose the rider, then the products, quantities and amounts.",
      "In the evening, open Close day. Enter how many came back, and the rest is marked as delivered. Returned goods go back into stock.",
    ],
  },
  {
    title: "See where everything stands",
    location: "Home · Stock · History · Reports",
    paragraphs: [
      "Home shows today's activity and anything still with riders. Stock shows what's on hand and warns you when it runs low.",
      "History lists every movement. Nothing is deleted, and mistakes are fixed with a correction and a reason. Reports gives a daily summary you can download as CSV, Excel or PDF.",
    ],
  },
] as const;
