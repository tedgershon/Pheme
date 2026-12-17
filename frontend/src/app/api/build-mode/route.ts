// Used by browser verification before running application pages or fixtures.
export function GET() {
  return Response.json(
    { mode: process.env.NODE_ENV },
    { headers: { "Cache-Control": "no-store" } },
  );
}
