export type WorkerService = {
    handles(request: Request): boolean;
    respond(request: Request, clientId?: string): Promise<Response>;
    receive?(message: unknown, clientId: string): Promise<void>;
};
