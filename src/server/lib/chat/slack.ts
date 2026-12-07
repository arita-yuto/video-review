import { ChatType } from "@/server/lib/chat/chat-type";
import { getSlackClient, getSlackConfig, postSlackMessage, slackErrorReason } from "@/server/lib/integrations/slack";
import { prisma } from "@/server/lib/db";

export async function chatSlack(ctx: ChatType): Promise<boolean> {
    let SlackClient: Awaited<ReturnType<typeof getSlackClient>>;
    try {
        SlackClient = await getSlackClient();
    } catch {
        // A saved token that cannot be decrypted must not stop the webhook and email posts after this one.
        return false;
    }
    if (!SlackClient){
        return false;
    }
    
    const { channel } = await getSlackConfig();
    if (!channel) {
        console.warn("slack channel missing");
        return false;
    }

    if (!ctx.screenshot) {
        console.warn("not found screenshot");
        return false;
    }

    const file = ctx.screenshot as File;
    let comment = "";
    comment += `${ctx.folderKey}/${ctx.videoTitle}\n`;
    comment += `${ctx.userName}\n`;
    comment += `${ctx.commentText}\n`;
    comment += `<${ctx.videoLink}|VideoReview LINK>\n`;
    if (ctx.scenePath) {
        comment += `<${ctx.sceneLink}|Open Scene>\n`;
    }

    let posted: Awaited<ReturnType<typeof postSlackMessage>>;
    try {
        posted = await postSlackMessage(SlackClient, channel, comment, file);
    } catch (e) {
        // A refusal from Slack must not stop the webhook and email posts after this one either.
        console.warn(`failed to post to slack: ${slackErrorReason(e)}`);
        return false;
    }

    await prisma.slackMessage.create({
        data: {
            videoCommentId: ctx.commentId,
            ts: posted.ts.replace('.', ''),
            channelId: posted.channel,
        },
    });
    
    return true;
}