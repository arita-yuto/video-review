import { OpenAPIHono as Hono } from "@hono/zod-openapi";
import { v1Router } from "@/server/routes/v1";
import { swaggerUI } from "@hono/swagger-ui";
import { ensurePrismaWarmup } from "@/server/lib/db";
import { handleServerError } from "@/server/lib/server-error";
import { RENEWED_TOKEN_HEADER, renewedTokenOf } from "@/server/lib/token";
import { setAuthCookie } from "@/server/lib/set-auth-cookie";

const apiVersion = "v1";

export const app = new Hono().basePath("/api");

// A JWT renewed while authorizing the request goes back on the same response: the cookie for media, the header for the client.
app.use("*", async (c, next) => {
    await next();

    const renewedToken = renewedTokenOf(c.req.raw);
    if (renewedToken) {
        setAuthCookie(c, renewedToken);
        c.header(RENEWED_TOKEN_HEADER, renewedToken);

        // A route's own Cache-Control would let a shared cache store this response and replay the token.
        c.header("Cache-Control", "no-store");
    }
});

app.route(`/${apiVersion}`, v1Router);

// Calls the API in process through the same routes, auth and onError an outside client goes through.
export const api = (path: string, init?: RequestInit) => app.request(`/api/${apiVersion}${path}`, init);

// A thrown ServerError is rendered here, so guarded routes can just call authorize().
app.onError(handleServerError);

// OpenAPI and Swagger UI
app.doc('/specification', {
    openapi: '3.0.0',
    info: {
        title: 'API',
        version: '1.0.0',
    },
});

app.get('/docs',
    swaggerUI({
        url: '/api/specification',
    })
);

app.get('/internal/warmup', async (c) => {
   const ret = await ensurePrismaWarmup();
   if (ret) return c.json({ status: true });
   return c.json({ status: false });
});
