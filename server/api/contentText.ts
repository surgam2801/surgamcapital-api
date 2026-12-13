// Built-in text, copied from the app's own screens. A published row in content_items replaces it,
// so the team can edit or translate text without a release.

export type Article = { slug: string; title: string; summary: string; iconKey: string; sections: { heading: string; body: string }[] };
export type Page = { slug: string; title: string; body: string };
export type Topic = { slug: string; keywords: string[]; text: string; offerTeam?: boolean; actions?: { label: string; route: string }[] };

export const ARTICLES: Article[] = [
  {
    slug: "mutual-fund-basics",
    title: "Mutual Fund Basics",
    summary: "Understand pooling, units and professional fund management.",
    iconKey: "account_balance",
    sections: [
      { heading: "What is a mutual fund?", body: "A mutual fund pools money from many investors and invests it according to a stated objective. A professional fund manager manages the portfolio within the fund’s investment rules." },
      { heading: "How units work", body: "When you invest, you receive units at the applicable net asset value (NAV). The number of units depends on the amount invested and the applicable NAV." },
    ],
  },
  {
    slug: "types-of-mutual-funds",
    title: "Types of Mutual Funds",
    summary: "Learn about equity, debt, hybrid and solution-oriented funds.",
    iconKey: "category",
    sections: [
      { heading: "Fund categories", body: "Mutual funds may invest primarily in shares, bonds, money market instruments or a mix. Their category and scheme information document describe the intended investment strategy." },
      { heading: "Compare carefully", body: "Compare objective, portfolio, risk, cost and liquidity. Scheme category alone does not establish that a fund is suitable for every investor." },
    ],
  },
  {
    slug: "understanding-sip",
    title: "Understanding SIP",
    summary: "See how periodic investing works and when it may be useful.",
    iconKey: "autorenew",
    sections: [
      { heading: "A systematic investment plan", body: "A SIP is a method of investing a fixed amount at regular intervals. It does not guarantee returns and does not remove market risk." },
      { heading: "Plan consistently", body: "Use a schedule that fits your cash flow and investment horizon. Market-linked investments can fall in value." },
    ],
  },
  {
    slug: "risk-and-returns",
    title: "Risk and Returns",
    summary: "Understand the relationship between risk, time and returns.",
    iconKey: "show_chart",
    sections: [
      { heading: "No assured returns", body: "Market-linked mutual funds do not offer assured returns. Values can rise or fall because of market, interest-rate and credit risks." },
      { heading: "Match the investment horizon", body: "Review the scheme riskometer, investment horizon and your ability to accept losses before choosing a category." },
    ],
  },
  {
    slug: "understanding-nav",
    title: "Understanding NAV",
    summary: "Learn what NAV represents and why it is not a valuation signal.",
    iconKey: "calculate",
    sections: [
      { heading: "Net asset value", body: "NAV represents the per-unit net value of the scheme’s assets after liabilities. It is calculated according to applicable regulations and scheme documents." },
      { heading: "Do not compare NAVs alone", body: "A higher or lower NAV does not indicate a better or worse fund. Compare objective, portfolio, costs and risk instead." },
    ],
  },
  {
    slug: "portfolio-diversification",
    title: "Portfolio Diversification",
    summary: "Learn why spreading investments across assets can reduce concentration.",
    iconKey: "pie_chart",
    sections: [
      { heading: "Diversification", body: "Diversification means spreading investments across assets that may behave differently. It may reduce concentration but cannot eliminate losses." },
      { heading: "Review periodically", body: "Review allocation and goals over time. Diversification is not personalized advice and does not guarantee a return." },
    ],
  },
];

/** Privacy, terms and contact are placeholders in the app too. They need final text before launch. */
export const PAGES: Page[] = [
  { slug: "about", title: "About Us", body: "Surgam Capital is designed to help investors learn about mutual funds and navigate digital investment services with clarity." },
  { slug: "contact", title: "Contact Us", body: "Contact information will be added before public launch." },
  { slug: "privacy", title: "Privacy Policy", body: "This placeholder describes where the privacy policy will appear. Production release requires a reviewed policy covering data collection, retention and user rights." },
  { slug: "terms", title: "Terms and Conditions", body: "This placeholder describes the terms of use for Surgam Capital. Final terms should be reviewed before public release." },
  { slug: "risk", title: "Risk Disclosure", body: "Mutual fund investments are subject to market risks. Read all scheme-related documents carefully before investing." },
];

const EXPLORE = { label: "Explore funds", route: "/explore" };
const PORTFOLIO = { label: "Portfolio", route: "/investor/portfolio" };
const GOALS = { label: "Goals", route: "/calculators" };

/**
 * Sakhi's approved answers, tried in this order. Keywords match at the start of a word.
 * The first topic must stay first: a question about which fund to buy never gets a fund name.
 */
export const TOPICS: Topic[] = [
  {
    slug: "recommend",
    keywords: ["recommend", "which fund", "best fund", "suggest", "should i"],
    text: "I can’t recommend specific funds. Your advisor looks at your goals and risk before suggesting a plan. Want to talk to them?",
    offerTeam: true,
  },
  {
    slug: "kyc",
    keywords: ["kyc", "verification", "pan", "aadhaar"],
    text: "{kycStatus} KYC takes about 3 minutes with PAN, Aadhaar OTP and a selfie. If it is under review, approval usually takes a few hours and up to 2 working days.",
    actions: [{ label: "Open KYC", route: "/investor/onboarding" }],
  },
  {
    slug: "pause",
    keywords: ["pause", "stop", "cancel", "skip", "change date", "sip date"],
    text: "Open My SIPs, tap the SIP and choose “Pause or stop SIP”. Changes apply from the next instalment; an instalment already sent to the bank may still be debited.",
    actions: [{ label: "My SIPs", route: "/investor/portfolio/sips" }],
  },
  {
    slug: "sip",
    keywords: ["sip", "start investing", "invest", "lump"],
    text: "Pick a fund in Explore and tap “Start a SIP” or “Lump sum”. You choose the amount and date, then confirm with an OTP. A SIP of ₹500 a month is enough to begin in most funds.",
    actions: [EXPLORE, { label: "Plan a goal", route: "/calculators" }],
  },
  {
    slug: "redeem",
    keywords: ["redeem", "withdraw", "sell", "money back"],
    text: "Tap Redeem on the Portfolio page and choose the fund. Money usually reaches your bank in 1–3 working days (liquid funds by the next working day). ELSS units are locked in for 3 years.",
    actions: [PORTFOLIO],
  },
  {
    slug: "nav-cutoff",
    keywords: ["nav", "cut-off", "cutoff", "cut off", "time"],
    text: "For most equity and debt funds, money that reaches the fund house before 3 PM on a business day gets that day’s NAV; liquid and overnight funds use 1:30 PM. Later orders get the next day’s NAV.",
  },
  {
    slug: "tax",
    keywords: ["tax", "capital gain", "statement", "elss", "80c"],
    text: "Your capital gains and transaction statements are under Portfolio → Tax. ELSS funds qualify for Section 80C with a 3 year lock-in. For your tax situation, your advisor can help.",
    offerTeam: true,
    actions: [PORTFOLIO],
  },
  {
    slug: "charges",
    keywords: ["charge", "fee", "expense", "commission", "cost"],
    text: "There is no fee to use the app. Each fund charges an expense ratio, shown on its fund page, and your advisor’s share of it is shown before you invest. Some funds have an exit load if you redeem early.",
    actions: [EXPLORE],
  },
  {
    slug: "goal",
    keywords: ["goal", "plan", "retire", "education", "house", "home"],
    text: "Open Goals, pick a goal, set the amount and year, and tap “Build my plan”. Your goals and their progress then show on Portfolio.",
    actions: [GOALS],
  },
  {
    slug: "advisor",
    keywords: ["advisor", "human", "person", "call", "talk", "agent", "help"],
    text: "Sure. You can book a callback or chat with your advisor here.",
    offerTeam: true,
  },
  { slug: "greeting", keywords: ["hi", "hello", "hey", "namaste"], text: "Namaste! Ask me about KYC, SIPs, redemptions, NAV or taxes." },
];

export const FALLBACK: Topic = {
  slug: "fallback",
  keywords: [],
  text: "I’m not sure about that yet. Try one of the topics above, or let the Surgam Capital team help you.",
  offerTeam: true,
};

export const KYC_LINES: Record<string, string> = {
  SIGNED_OUT: "Sign in to see your KYC status.",
  NOT_STARTED: "You have not started KYC yet.",
  OTP_SENT: "Your KYC is in progress. Enter the Aadhaar OTP to continue.",
  SELFIE_REQUIRED: "Your KYC is in progress. A selfie is the next step.",
  READY_TO_SUBMIT: "Your KYC is ready to submit.",
  UNDER_REVIEW: "Your KYC is under review.",
  COMPLETED: "Your KYC is complete.",
  REJECTED: "Your KYC was not approved. Open KYC to see why and try again.",
};
