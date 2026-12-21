// Version 2 of the risk questionnaire: decided by how investors behave, not only by what they say.
// It is not written to any database by itself: `npm run risk -- add-v2` adds it as a draft, and a
// person activates it (`npm run risk -- activate <n> --by "Full Name"`). The mock server activates it.
//
// Three parts, scored separately because mixing them makes the result unreliable:
//   CAPACITY  (6) the loss the investor's finances can bear. Unchanged from version 1.
//   TOLERANCE (6) the risk they want, asked as rupee choices rather than "how risky are you" labels,
//             in the manner of the Grable and Lytton scale. One question (coinToss) measures loss aversion.
//   COMPOSURE (5) what they have done, or would do, when prices fall. An answer worth 0 points means there
//             is nothing to judge by (never invested, or not invested during a fall): the investor is
//             UNTESTED. An answer below a question's pass minimum means NOT_PASSED. Otherwise PASSED.
// Composure lowers the tier when stated tolerance runs well ahead of behaviour, and only investors who
// passed it get Growth where a more careful portfolio is named for the rest (see riskRules.ts).
import { FIRST_VERSION } from "./riskQuestionnaireV1";
import type { Question, Rules, Tier } from "./riskRules";

type Words = [en: string, hi: string, mr: string];
type Answer = [points: number, text: Words];

const words = ([en, hi, mr]: Words) => ({ en, hi, mr });

const TOLERANCE: [code: string, text: Words, answers: Words[]][] = [
  ["selfView", ["Compared with people you know, how do you handle money risk?", "अपने जान-पहचान वालों की तुलना में, आप पैसों का जोखिम कैसे लेते हैं?", "तुमच्या ओळखीच्या लोकांच्या तुलनेत, तुम्ही पैशांची जोखीम कशी घेता?"], [
    ["I avoid it", "मैं उससे बचता/बचती हूँ", "मी ती टाळतो/टाळते"],
    ["I am cautious", "मैं सावधान रहता/रहती हूँ", "मी सावध असतो/असते"],
    ["I take it after research", "सोच-समझकर लेता/लेती हूँ", "विचारपूर्वक घेतो/घेते"],
    ["I look for it", "मैं जोखिम ढूँढता/ढूँढती हूँ", "मी जोखीम शोधतो/शोधते"],
  ]],
  ["sureOrChance", ["Which prize would you pick?", "आप कौन-सा इनाम चुनेंगे?", "तुम्ही कोणते बक्षीस निवडाल?"], [
    ["₹10,000 for sure", "पक्के ₹10,000", "नक्की ₹10,000"],
    ["A 75% chance of ₹15,000", "₹15,000 मिलने की 75% संभावना", "₹15,000 मिळण्याची 75% शक्यता"],
    ["A 50% chance of ₹25,000", "₹25,000 मिलने की 50% संभावना", "₹25,000 मिळण्याची 50% शक्यता"],
    ["A 25% chance of ₹60,000", "₹60,000 मिलने की 25% संभावना", "₹60,000 मिळण्याची 25% शक्यता"],
  ]],
  ["coinToss", ["A coin toss: tails, you lose ₹5,000. How much must heads pay before you would play?", "सिक्का उछाला जाए: टेल आने पर आप ₹5,000 हारेंगे। हेड आने पर कितना मिले, तब आप खेलेंगे?", "नाणेफेक: काटा आल्यास तुम्ही ₹5,000 हराल. छापा आल्यास किती मिळाले तर तुम्ही खेळाल?"], [
    ["₹20,000 or more, or I would not play", "₹20,000 या ज़्यादा, या मैं नहीं खेलूँगा/खेलूँगी", "₹20,000 किंवा जास्त, किंवा मी खेळणार नाही"],
    ["₹15,000", "₹15,000", "₹15,000"],
    ["₹10,000", "₹10,000", "₹10,000"],
    ["₹6,000", "₹6,000", "₹6,000"],
  ]],
  ["yearRange", ["For every ₹1 lakh, which range of outcomes after one year would you choose?", "हर ₹1 लाख पर, एक साल बाद आप कौन-सी संभावित सीमा चुनेंगे?", "प्रत्येक ₹1 लाखावर, एका वर्षानंतर तुम्ही कोणती संभाव्य मर्यादा निवडाल?"], [
    ["₹96,000 to ₹1,10,000", "₹96,000 से ₹1,10,000", "₹96,000 ते ₹1,10,000"],
    ["₹90,000 to ₹1,18,000", "₹90,000 से ₹1,18,000", "₹90,000 ते ₹1,18,000"],
    ["₹82,000 to ₹1,28,000", "₹82,000 से ₹1,28,000", "₹82,000 ते ₹1,28,000"],
    ["₹72,000 to ₹1,40,000", "₹72,000 से ₹1,40,000", "₹72,000 ते ₹1,40,000"],
  ]],
  ["regret", ["Which would bother you more?", "आपको किस बात का ज़्यादा बुरा लगेगा?", "तुम्हाला कोणत्या गोष्टीचे जास्त वाईट वाटेल?"], [
    ["Losing 15% of my money", "अपने पैसे का 15% खोना", "माझ्या पैशांपैकी 15% गमावणे"],
    ["Mostly the loss", "ज़्यादातर नुकसान", "बहुतेक तोटा"],
    ["Both about the same", "दोनों लगभग बराबर", "दोन्ही साधारण सारखेच"],
    ["Missing a 30% rise", "30% की बढ़त से चूक जाना", "30% वाढ हुकणे"],
  ]],
  FIRST_VERSION_OBJECTIVE(),
];

/** The main-objective question from version 1, unchanged. */
function FIRST_VERSION_OBJECTIVE(): [string, Words, Words[]] {
  const q = FIRST_VERSION.questions.find((x) => x.code === "objective")!;
  const w = (t: Question["text"]): Words => [t.en, t.hi!, t.mr!];
  return [q.code, w(q.text), q.options.map((o) => w(o.text))];
}

const COMPOSURE: [code: string, passMinPoints: number | null, text: Words, answers: Answer[]][] = [
  ["sellPoint", 3, ["Your ₹5 lakh investment starts to fall. At what point would you sell?", "आपका ₹5 लाख का निवेश गिरने लगे। आप किस बिंदु पर बेचेंगे?", "तुमची ₹5 लाखांची गुंतवणूक घसरू लागली. तुम्ही कोणत्या टप्प्यावर विकाल?"], [
    [1, ["When it is down 10%", "10% गिरने पर", "10% घसरल्यावर"]],
    [2, ["When it is down 20%", "20% गिरने पर", "20% घसरल्यावर"]],
    [3, ["When it is down 30%", "30% गिरने पर", "30% घसरल्यावर"]],
    [4, ["I would not sell; I would add more", "मैं नहीं बेचूँगा/बेचूँगी, और लगाऊँगा/लगाऊँगी", "मी विकणार नाही; आणखी गुंतवेन"]],
  ]],
  ["checkFrequency", null, ["When markets are falling, how often would you check your investments?", "जब बाज़ार गिर रहा हो, आप अपने निवेश कितनी बार देखेंगे?", "बाजार घसरत असताना तुम्ही तुमची गुंतवणूक किती वेळा तपासाल?"], [
    [1, ["Several times a day, worried", "दिन में कई बार, चिंता के साथ", "दिवसातून अनेकदा, काळजीने"]],
    [2, ["Every day", "हर दिन", "दररोज"]],
    [3, ["Every week", "हर हफ़्ते", "दर आठवड्याला"]],
    [4, ["Once a month or less", "महीने में एक बार या कम", "महिन्यातून एकदा किंवा कमी"]],
  ]],
  ["pastFall", 3, ["In the March 2020 crash, or another big fall, what did you do with your investments?", "मार्च 2020 की गिरावट में, या किसी और बड़ी गिरावट में, आपने अपने निवेश का क्या किया?", "मार्च 2020 च्या घसरणीत, किंवा दुसऱ्या मोठ्या घसरणीत, तुम्ही तुमच्या गुंतवणुकीचे काय केले?"], [
    [0, ["I was not investing then", "तब मैं निवेश नहीं करता/करती था/थी", "तेव्हा मी गुंतवणूक करत नव्हतो/नव्हते"]],
    [1, ["Sold most of them", "ज़्यादातर बेच दिया", "बहुतेक विकली"]],
    [2, ["Sold some, or stopped my SIPs", "कुछ बेचा, या SIP रोक दी", "काही विकली, किंवा SIP थांबवली"]],
    [3, ["Held on", "बनाए रखा", "तशीच ठेवली"]],
    [4, ["Invested more", "और निवेश किया", "आणखी गुंतवणूक केली"]],
  ]],
  ["sipPause", null, ["Have you ever paused or stopped a SIP because markets fell?", "क्या आपने कभी बाज़ार गिरने की वजह से SIP रोकी या बंद की है?", "बाजार घसरल्यामुळे तुम्ही कधी SIP थांबवली किंवा बंद केली आहे का?"], [
    [1, ["Yes, more than once", "हाँ, एक से ज़्यादा बार", "हो, एकापेक्षा जास्त वेळा"]],
    [2, ["Yes, once", "हाँ, एक बार", "हो, एकदा"]],
    [2, ["I have not had a SIP", "मेरी कोई SIP नहीं रही", "माझी कोणतीही SIP नव्हती"]],
    [3, ["Never", "कभी नहीं", "कधीच नाही"]],
    [4, ["Never, and I increased it", "कभी नहीं, बल्कि बढ़ाई", "कधीच नाही, उलट वाढवली"]],
  ]],
  ["experience", null, FIRST_VERSION_EXPERIENCE().text, FIRST_VERSION_EXPERIENCE().answers],
];

/** The experience question from version 1. "Not invested yet" now scores 0: nothing to judge by. */
function FIRST_VERSION_EXPERIENCE(): { text: Words; answers: Answer[] } {
  const q = FIRST_VERSION.questions.find((x) => x.code === "experience")!;
  const w = (t: Question["text"]): Words => [t.en, t.hi!, t.mr!];
  return { text: w(q.text), answers: q.options.map((o, i) => [i, w(o.text)] as Answer) };
}

// Growth is named for these rows only when composure is PASSED; the rest get Growth-lite.
const portfolios = (fiveToSeven: [Portfolio, Portfolio | null], sevenPlus: [Portfolio, Portfolio | null]) =>
  [
    [0, 3, ["SHORT_TERM_GOAL", null]],
    [3, 5, ["RETIREE", null]],
    [5, 7, fiveToSeven],
    [7, null, sevenPlus],
  ] as const;
type Portfolio = Rules["portfolios"][number]["portfolio"];
const GATED: [Portfolio, Portfolio] = ["GROWTH", "GROWTH_LITE"];

type Line = [category: string, assetClass: string, weightPct: number, flags?: "high" | "midSmall"];
// From the "MFD Scoring Model v1" workbook (Model_Portfolios). "high": its schemes usually carry a High or
// Very High riskometer; "midSmall": also a mid or small cap category.
const MIX: Record<Portfolio, Line[]> = {
  GROWTH: [["Large Cap", "Equity", 30, "high"], ["Flexi Cap", "Equity", 30, "high"], ["Mid Cap", "Equity", 15, "midSmall"], ["Small Cap", "Equity", 5, "midSmall"], ["Short Duration", "Debt", 20]],
  GROWTH_LITE: [["Large Cap", "Equity", 25, "high"], ["Flexi Cap", "Equity", 25, "high"], ["Mid Cap", "Equity", 10, "midSmall"], ["Balanced Advantage", "Hybrid", 15, "high"], ["Short Duration", "Debt", 25]],
  RETIREE: [["Large Cap", "Equity", 15, "high"], ["Balanced Advantage", "Hybrid", 25, "high"], ["Corporate Bond", "Debt", 30], ["Short Duration", "Debt", 30]],
  SHORT_TERM_GOAL: [["Liquid", "Cash-like", 30], ["Money Market", "Cash-like", 40], ["Arbitrage", "Cash-like", 30]],
};
// Riskometer limits by profile, [High or Very High share, mid and small cap share], from the plan.
// Moderate investors who have not passed composure get the tighter pair.
const LIMITS: [Tier, boolean, number, number][] = [
  ["CONSERVATIVE", true, 40, 0], ["CONSERVATIVE", false, 40, 0],
  ["MODERATE", true, 80, 20], ["MODERATE", false, 75, 10],
  ["MODERATELY_AGGRESSIVE", true, 90, 25], ["MODERATELY_AGGRESSIVE", false, 90, 25],
  ["AGGRESSIVE", true, 100, 35], ["AGGRESSIVE", false, 100, 35],
];

export const PSYCHOMETRIC_VERSION: Omit<Rules, "status" | "version"> = {
  validMonths: 12,
  note: "Behaviour-based: adds COMPOSURE (past behaviour in falls) and rupee-choice tolerance questions",
  questions: [
    ...FIRST_VERSION.questions.filter((q) => q.section === "CAPACITY"),
    ...TOLERANCE.map(([code, text, answers], i) => ({
      code,
      section: "TOLERANCE" as const,
      position: i + 1,
      text: words(text),
      options: answers.map((a, j) => ({ number: j + 1, points: j + 1, text: words(a) })),
    })),
    ...COMPOSURE.map(([code, passMinPoints, text, answers], i) => ({
      code,
      section: "COMPOSURE" as const,
      position: i + 1,
      passMinPoints,
      text: words(text),
      options: answers.map(([points, a], j) => ({ number: j + 1, points, text: words(a) })),
    })),
  ],
  // Six questions of 1 to 4 points in each banded section: the same totals, 6 to 24, as version 1.
  bands: FIRST_VERSION.bands,
  portfolios: (
    [
      ["CONSERVATIVE", portfolios(["RETIREE", null], ["RETIREE", null])],
      ["MODERATE", portfolios(["GROWTH_LITE", null], GATED)],
      ["MODERATELY_AGGRESSIVE", portfolios(GATED, ["GROWTH", null])],
      ["AGGRESSIVE", portfolios(GATED, ["GROWTH", null])],
    ] as const
  ).flatMap(([tier, rows]) => rows.map(([fromYears, toYears, [portfolio, withoutComposure]]) => ({ tier, fromYears, toYears, portfolio, withoutComposure }))),
  proposal: {
    rangePct: 2, // the low and high return cases are the expected return minus and plus 2 points
    // Assumptions, never promises.
    returns: [["Equity", 10], ["Hybrid", 8.5], ["Debt", 6.5], ["Cash-like", 6]].map(([assetClass, expectedReturnPct]) => ({ assetClass: assetClass as string, expectedReturnPct: expectedReturnPct as number })),
    lines: (Object.entries(MIX) as [Portfolio, Line[]][]).flatMap(([portfolio, lines]) =>
      lines.map(([category, assetClass, weightPct, flags]) => ({ portfolio, category, assetClass, weightPct, highRisk: !!flags, midSmall: flags === "midSmall" })),
    ),
    limits: LIMITS.map(([tier, composurePassed, highRiskPct, midSmallPct]) => ({ tier, composurePassed, highRiskPct, midSmallPct })),
  },
};
