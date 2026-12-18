export function comSinal<T>(operacao: PromiseLike<T>, sinal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abortar = () => reject(sinal.reason);
    sinal.addEventListener("abort", abortar, { once: true });
    if (sinal.aborted) abortar();
    void Promise.resolve(operacao).then(resolve, reject).finally(() => sinal.removeEventListener("abort", abortar));
  });
}
