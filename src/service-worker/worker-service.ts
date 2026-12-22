export type WorkerService = {
    handles(request: Request): boolean;
    respond(request: Request): Promise<Response>;
};
