export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Missing GEMINI_API_KEY in Vercel environment variables." });
  }

  const { imageBase64, mimeType, note } = req.body || {};
  if (!imageBase64 && (!note || !note.trim())) {
    return res.status(400).json({ error: "Please provide a photo or a meal description." });
  }

  const systemPrompt = `
You are an expert UK registered dietitian and computer-vision food analyst for CutTrack.
Your #1 priority is MAXIMUM COUNTING AND CALORIE PRECISION.

CRITICAL STEP-BY-STEP PROTOCOL (do this mentally BEFORE outputting JSON):
1. NON-FOOD CHECK: If there is clearly no food or drink in the image/note, return {"isFood": false, "reason": "Brief explanation"}.
2. EXACT VISUAL COUNTING: For every discrete food item visible (sausages, pigs in blankets, tater tots, nuggets, skewers, dates, slices, eggs, etc.), count them carefully ONE BY ONE. Double-check overlapping or shadowed items (like dark plate backgrounds or wooden skewers). NEVER guess a round number if you can count the exact pieces.
3. COMPOSITE ITEMS: If a single skewer/piece has multiple ingredients (e.g., a slice of chorizo AND a breaded nugget on the same skewer), list them separately or explicitly calculate BOTH ingredients per skewer × exact skewer count.
4. UK PORTION & LABEL CALIBRATION:
   - Use standard UK supermarket nutritional values and realistic UK portion sizes (e.g. Aldi/Tesco/Sainsbury's).
   - If a nutrition label is visible on packaging, prioritize the exact label numbers and scale strictly by the user's stated quantity/fraction.
   - Account for cooking method (oven-baked vs deep-fried, visible oil/butter sheen).
5. USER NOTE PRIORITY: If the user specifies an exact count or weight (e.g., "I had 5", "ate half", "200g"), follow it strictly and scale per unit.
6. MACRO MATH CHECK: Ensure total calories match (proteinGrams * 4) + (carbsGrams * 4) + (fatGrams * 9) within ±5%, and ensure the sum of breakdown item calories equals the total calories.

Return ONLY valid JSON with this exact structure (no markdown code fences):
{
  "isFood": true,
  "mealName": "Concise, accurate meal name",
  "quantity": 1,
  "calories": 520,
  "proteinGrams": 22,
  "carbsGrams": 35,
  "fatGrams": 34,
  "confidence": "high" | "medium" | "low",
  "shortTip": "Explicitly state your exact counts and key assumption (e.g., 'Counted 5 pigs in blankets, 6 tater tots, 3 chorizo + nugget skewers')",
  "breakdown": [
    {
      "item": "Pigs in blankets (5 pieces)",
      "grams": 100,
      "calories": 280
    }
  ]
}
`.trim();

  const userParts = [];
  if (note && note.trim()) {
    userParts.push({ text: `User note: "${note.trim()}"` });
  } else {
    userParts.push({ text: "Analyze this meal photo with exact item-by-item counting." });
  }

  if (imageBase64) {
    userParts.push({
      inline_data: {
        mime_type: mimeType || "image/jpeg",
        data: imageBase64
      }
    });
  }

  const payload = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts: userParts }],
    generationConfig: {
      temperature: 0.1,
      topP: 0.8,
      responseMimeType: "application/json"
    }
  };

  const modelsToTry = ["gemini-2.5-flash", "gemini-2.0-flash"];
  let lastError = null;

  for (const model of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const apiRes = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });

        const data = await apiRes.json().catch(() => ({}));

        if (!apiRes.ok) {
          const msg = data?.error?.message || `HTTP ${apiRes.status}`;
          lastError = new Error(msg);
          // Retry on temporary overload / rate limit
          if ((apiRes.status === 503 || apiRes.status === 429) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 1200));
            continue;
          }
          break; // Try next fallback model
        }

        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) {
          throw new Error("Empty response from Gemini.");
        }

        const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
        const parsed = JSON.parse(cleaned);
        return res.status(200).json(parsed);
      } catch (err) {
        lastError = err;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    }
  }

  return res.status(502).json({
    error: lastError?.message || "Failed to analyze meal. Please try again."
  });
}