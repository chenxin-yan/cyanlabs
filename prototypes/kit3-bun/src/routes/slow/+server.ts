export function GET() {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("started\n"));
        setTimeout(() => {
          controller.enqueue(new TextEncoder().encode("finished\n"));
          controller.close();
        }, 500);
      },
    }),
    { headers: { "content-type": "text/plain" } },
  );
}
