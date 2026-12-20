// Side-effect import: installs .openapi() on zod schemas, which the generated module lacks.
import "@hono/zod-openapi";
import { z } from "zod";
import { JsonValueSchema, VideoSchema as VideoRow, VideoEventSchema as VideoEventRow } from "@/schema/zod";
import { PERMISSIONS } from "@/lib/role";

// The generated JsonValueSchema is recursive (z.lazy); registering it under a name makes
// zod-to-openapi emit a $ref instead of expanding it until the stack overflows.
export const JsonValue = JsonValueSchema.openapi("JsonValue");

// permissions is what the caller may do on this video, so it is not a column.
export const VideoSchema = VideoRow.extend({ links: JsonValue, permissions: z.enum(PERMISSIONS).array() });
export const VideoEventSchema = VideoEventRow.extend({ links: JsonValue });
