import "dotenv/config";
const ids = process.argv.slice(2);
const q = ids.map((i) => `endpoint_id=${encodeURIComponent(i)}`).join("&");
const res = await fetch(`https://api.fal.ai/v1/models/pricing?${q}`, { headers: { Authorization: `Key ${process.env.FAL_KEY}` } });
console.log(res.status, JSON.stringify(await res.json(), null, 1).slice(0, 3000));
