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

    const promptText = `You are a nutrition tracker assistant.
First, check if the photo and/or user note actually contains any food, drink, supplement, or nutrition label.
- If the image clearly shows non-food items (e.g. a TV, Christmas tree, furniture, pet, person, car, etc.) AND the user note does not describe a food or drink, set "isFood" to false and explain briefly in "reason".
- If it IS food, drink, protein powder/shake, or a nutrition label, set "isFood" to true and estimate the nutrition. If front-of-pack numbers or a nutrition label are visible (e.g. "17g protein / 109 kcal"), use those exact figures per serving unless the note says otherwise. Account for liquid calories (milk, juice, coffee drinks, alcohol, shakes).

User note: "${note || "None"}"

Return ONLY valid JSON with these exact keys (no markdown fences, no extra text):
{ "isFood": boolean, "reason": string, "mealName": string, "calories": number, "proteinGrams": number, "carbsGrams": number, "fatGrams": number, "shortTip": string }`;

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
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: "application/json"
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
      calories: Number(parsed.calories) || 0,
      proteinGrams: Number(parsed.proteinGrams) || 0,
      carbsGrams: Number(parsed.carbsGrams) || 0,
      fatGrams: Number(parsed.fatGrams) || 0,
      shortTip: parsed.shortTip || ""
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Failed to analyze meal" });
  }
}