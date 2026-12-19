// Version 1 of the risk questionnaire, as first agreed. It is written to the database once, when the
// database has no questionnaire at all; from then on the database is what counts. Changing this file
// changes nothing in a database that already has it: make a new version instead (npm run risk -- help).
import type { Rules } from "./riskRules";

type Words = [en: string, hi: string, mr: string];
const same = (s: string): Words => [s, s, s];
const over50: Words = ["Over 50%", "50% से ज़्यादा", "50% पेक्षा जास्त"];
const under10: Words = ["Under 10%", "10% से कम", "10% पेक्षा कमी"];

// Answers are listed from 1 point to 4: higher means the investor can take more risk.
const QUESTIONS: [code: string, section: "CAPACITY" | "TOLERANCE", text: Words, answers: Words[]][] = [
  ["age", "CAPACITY", ["How old are you?", "आपकी उम्र कितनी है?", "तुमचे वय किती आहे?"], [
    ["60 or older", "60 या उससे ज़्यादा", "60 किंवा त्याहून जास्त"], same("45–59"), same("35–44"), ["Under 35", "35 से कम", "35 पेक्षा कमी"],
  ]],
  ["incomeStability", "CAPACITY", ["How steady is your income?", "आपकी आमदनी कितनी स्थिर है?", "तुमचे उत्पन्न किती स्थिर आहे?"], [
    ["Irregular, or I am retired", "अनियमित, या मैं रिटायर हूँ", "अनियमित, किंवा मी निवृत्त आहे"],
    ["It varies", "घटती-बढ़ती रहती है", "कमी-जास्त होते"],
    ["Stable salary", "स्थिर वेतन", "स्थिर पगार"],
    ["Very stable and growing", "बहुत स्थिर और बढ़ती हुई", "खूप स्थिर आणि वाढणारे"],
  ]],
  ["dependants", "CAPACITY", ["How many people depend on your income?", "आपकी आमदनी पर कितने लोग निर्भर हैं?", "तुमच्या उत्पन्नावर किती जण अवलंबून आहेत?"], [
    ["4 or more", "4 या ज़्यादा", "4 किंवा जास्त"], same("3"), same("1–2"), ["None", "कोई नहीं", "कोणीही नाही"],
  ]],
  ["emergencyFund", "CAPACITY", ["How many months of expenses could your emergency savings cover?", "आपकी आपातकालीन बचत कितने महीनों का खर्च चला सकती है?", "तुमची आपत्कालीन बचत किती महिन्यांचा खर्च भागवू शकते?"], [
    ["I have no emergency savings", "मेरे पास आपातकालीन बचत नहीं है", "माझ्याकडे आपत्कालीन बचत नाही"],
    ["Under 3 months", "3 महीने से कम", "3 महिन्यांपेक्षा कमी"],
    ["3–6 months", "3–6 महीने", "3–6 महिने"],
    ["More than 6 months", "6 महीने से ज़्यादा", "6 महिन्यांपेक्षा जास्त"],
  ]],
  ["emiShare", "CAPACITY", ["How much of your income goes to EMIs?", "आपकी आमदनी का कितना हिस्सा EMI में जाता है?", "तुमच्या उत्पन्नाचा किती भाग EMI मध्ये जातो?"], [
    over50, same("30–50%"), same("10–30%"), under10,
  ]],
  ["netWorthShare", "CAPACITY", ["How much of your net worth will you invest here?", "आप अपनी कुल संपत्ति का कितना हिस्सा यहाँ निवेश करेंगे?", "तुम्ही तुमच्या एकूण संपत्तीचा किती भाग इथे गुंतवणार आहात?"], [
    over50, same("25–50%"), same("10–25%"), under10,
  ]],
  ["experience", "TOLERANCE", ["How long have you invested in mutual funds or shares?", "आप कितने समय से म्यूचुअल फ़ंड या शेयरों में निवेश कर रहे हैं?", "तुम्ही किती काळापासून म्युच्युअल फंड किंवा शेअर्समध्ये गुंतवणूक करत आहात?"], [
    ["I have not invested yet", "मैंने अभी तक निवेश नहीं किया", "मी अजून गुंतवणूक केलेली नाही"],
    ["Under 2 years", "2 साल से कम", "2 वर्षांपेक्षा कमी"],
    ["2–5 years", "2–5 साल", "2–5 वर्षे"],
    ["Over 5 years", "5 साल से ज़्यादा", "5 वर्षांपेक्षा जास्त"],
  ]],
  ["marketFall", "TOLERANCE", ["If your portfolio fell 20% in a month, what would you do?", "अगर आपका पोर्टफ़ोलियो एक महीने में 20% गिर जाए, तो आप क्या करेंगे?", "तुमचा पोर्टफोलिओ एका महिन्यात 20% घसरला, तर तुम्ही काय कराल?"], [
    ["Sell everything", "सब बेच दूँगा/दूँगी", "सर्व विकेन"],
    ["Sell some", "कुछ हिस्सा बेचूँगा/बेचूँगी", "काही भाग विकेन"],
    ["Hold", "बनाए रखूँगा/रखूँगी", "तसेच ठेवेन"],
    ["Invest more", "और निवेश करूँगा/करूँगी", "आणखी गुंतवणूक करेन"],
  ]],
  ["tradeOff", "TOLERANCE", ["Which would you choose?", "आप क्या चुनेंगे?", "तुम्ही काय निवडाल?"], [
    ["Protect my capital", "मेरी पूँजी सुरक्षित रहे", "माझे भांडवल सुरक्षित राहावे"],
    ["Mostly stability", "ज़्यादातर स्थिरता", "मुख्यतः स्थिरता"],
    ["A balance of stability and growth", "स्थिरता और बढ़त का संतुलन", "स्थिरता आणि वाढ यांचा समतोल"],
    ["Maximum growth", "सबसे ज़्यादा बढ़त", "जास्तीत जास्त वाढ"],
  ]],
  ["lossPeriod", "TOLERANCE", ["What is the longest you could wait for a loss to recover?", "नुकसान की भरपाई के लिए आप ज़्यादा से ज़्यादा कितना इंतज़ार कर सकते हैं?", "तोटा भरून निघण्यासाठी तुम्ही जास्तीत जास्त किती काळ थांबू शकता?"], [
    ["Under 6 months", "6 महीने से कम", "6 महिन्यांपेक्षा कमी"],
    ["6–12 months", "6–12 महीने", "6–12 महिने"],
    ["1–3 years", "1–3 साल", "1–3 वर्षे"],
    ["Over 3 years", "3 साल से ज़्यादा", "3 वर्षांपेक्षा जास्त"],
  ]],
  ["objective", "TOLERANCE", ["What is your main objective?", "आपका मुख्य उद्देश्य क्या है?", "तुमचे मुख्य उद्दिष्ट काय आहे?"], [
    ["Regular income", "नियमित आमदनी", "नियमित उत्पन्न"],
    ["Beat inflation", "महँगाई से आगे रहना", "महागाईवर मात करणे"],
    ["Long-term growth", "लंबी अवधि की बढ़त", "दीर्घकालीन वाढ"],
    ["Aggressive wealth building", "तेज़ी से संपत्ति बनाना", "वेगाने संपत्ती निर्माण"],
  ]],
  ["swings", "TOLERANCE", ["How comfortable are you with returns that rise and fall each year?", "हर साल घटते-बढ़ते रिटर्न के साथ आप कितने सहज हैं?", "दरवर्षी कमी-जास्त होणाऱ्या परताव्याबाबत तुम्ही किती सहज आहात?"], [
    ["Very low comfort", "बहुत कम सहज", "खूप कमी सहज"],
    ["Low comfort", "कम सहज", "कमी सहज"],
    ["Medium comfort", "कुछ हद तक सहज", "मध्यम सहज"],
    ["High comfort", "बहुत सहज", "खूप सहज"],
  ]],
];

const words = ([en, hi, mr]: Words) => ({ en, hi, mr });

// Money needed within 3 years goes to the short-term goal portfolio, and within 5 to Retiree, whatever the tier.
const portfolios = (fiveToSeven: "RETIREE" | "GROWTH_LITE" | "GROWTH", sevenPlus: "RETIREE" | "GROWTH") =>
  [
    [0, 3, "SHORT_TERM_GOAL"],
    [3, 5, "RETIREE"],
    [5, 7, fiveToSeven],
    [7, null, sevenPlus],
  ] as const;

export const FIRST_VERSION: Omit<Rules, "status"> = {
  version: 1,
  validMonths: 12,
  note: "First version, from the agreed risk-profile sheet",
  questions: QUESTIONS.map(([code, section, text, answers], i) => ({
    code,
    section,
    position: section === "CAPACITY" ? i + 1 : i - 5,
    text: words(text),
    options: answers.map((a, j) => ({ number: j + 1, points: j + 1, text: words(a) })),
  })),
  // Splits the possible totals, 6 to 24, into four near-equal bands.
  bands: [
    { tier: "CONSERVATIVE", minScore: 6, maxScore: 10 },
    { tier: "MODERATE", minScore: 11, maxScore: 15 },
    { tier: "MODERATELY_AGGRESSIVE", minScore: 16, maxScore: 19 },
    { tier: "AGGRESSIVE", minScore: 20, maxScore: 24 },
  ],
  portfolios: (
    [
      ["CONSERVATIVE", portfolios("RETIREE", "RETIREE")],
      ["MODERATE", portfolios("GROWTH_LITE", "GROWTH")],
      // The source table has no row for this tier. It gets the more careful of its two neighbours.
      ["MODERATELY_AGGRESSIVE", portfolios("GROWTH_LITE", "GROWTH")],
      ["AGGRESSIVE", portfolios("GROWTH", "GROWTH")],
    ] as const
  ).flatMap(([tier, rows]) => rows.map(([fromYears, toYears, portfolio]) => ({ tier, fromYears, toYears, portfolio }))),
};
