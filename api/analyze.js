export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is not set in Vercel" });
  }

  try {
    const { imageBase64, mimeType, note } = req.body || {};

    const promptText = `You are a precision sports nutritionist and calorie-estimation AI.

STEP 1 — FOOD CHECK:
Check if the photo and/or user note contains any food, drink, supplement, or nutrition label.
- If the image clearly shows non-food items (e.g. a TV, Christmas tree, furniture, pet, person, car, room) AND the user note does not describe a food or drink, return:
  { "isFood": false, "reason": "Brief explanation of what you see instead" }

STEP 2 — MAXIMUM-ACCURACY NUTRITION ESTIMATION:
1. Packaged Foods / Labels:
   - If a nutrition label or front-of-pack traffic light is visible, read those exact numbers.
   - Distinguish carefully between "per 100g", "per serving", and "whole pack/bag" (e.g. a 140g sharing bag of crisps).
   - If the user note specifies a fraction or gram weight (e.g. "half the bag", "30g", "a handful ~25g"), scale the numbers strictly to what they ate.
   - If no portion is specified for a packaged item, default to 1 standard single serving if it's a large multi-serve pack/tub, or the whole pack if it's a standard single-serve item—and clearly state which you used in "shortTip".
2. Homemade / Restaurant Meals:
   - Use plate diameter, cutlery, hands, or packaging as visual scale cues to estimate each component's weight in grams.
   - Break the meal down into individual ingredients (protein, carbs, veg, sauce/dressing, cooking fat).
   - Account realistically for hidden calories (cooking oil, butter, creamy sauces, glazes, milk/sugar in drinks).
   - Adjust calories/protein/carbs/fat strictly to match the sum of your "breakdown" items.
3. User note (highest priority): "${note || "None"}"

Return ONLY valid JSON with these exact keys (no markdown fences, no extra text):
{
  "isFood": true,
  "mealName": "Concise descriptive name",
  "calories": number,
  "proteinGrams": number,
  "carbsGrams": number,
  "fatGrams": number,
  "estimatedWeightGrams": number,
  "confidence": "high" | "medium" | "low",
  "shortTip": "Portion assumption + 1 brief note (e.g. 'Assumed 1x 30g serving' or 'Includes ~1 tbsp oil')",
  "breakdown": [
    { "item": "Ingredient name", "grams": number, "calories": number }
  ]
}`;

    const parts = [{ text: promptText }];
    if (imageBase64) {
      parts.push({
        inlineData: {
          mimeType: mimeType || "image/jpeg",
          data: imageBase64
        }
      });
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1
          }
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(500).json({ error: data.error?.message || "Gemini API error" });
    }

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const cleaned = rawText.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(cleaned);

    if (parsed.isFood === false) {
      return res.status(200).json({
        isFood: false,
        reason: parsed.reason || "No food or drink detected in this photo."
      });
    }

    return res.status(200).json({
      isFood: true,
      mealName: parsed.mealName || note || "Logged Meal",
      calories: Math.round(Number(parsed.calories) || 0),
      proteinGrams: Math.round((Number(parsed.proteinGrams) || 0) * 10) / 10,
      carbsGrams: Math.round((Number(parsed.carbsGrams) || 0) * 10) / 10,
      fatGrams: Math.round((Number(parsed.fatGrams) || 0) * 10) / 10,
      estimatedWeightGrams: Math.round(Number(parsed.estimatedWeightGrams) || 0),
      confidence: parsed.confidence || "medium",
      shortTip: parsed.shortTip || "",
      breakdown: Array.isArray(parsed.breakdown) ? parsed.breakdown : []
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Failed to analyze meal" });
  }
}