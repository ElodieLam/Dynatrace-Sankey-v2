type DqlTimeframe = {
  defaultTimeframeStart?: string;
  defaultTimeframeEnd?: string;
};

type DqlResult = {
  records: readonly unknown[];
  metadata?: {
    grail?: {
      queryId?: string;
      scannedBytes?: number;
      scannedRecords?: number;
    };
  };
};

export const logDqlQuery = (query: string, timeframe?: DqlTimeframe) => {
  const timeframeLabel =
    timeframe?.defaultTimeframeStart && timeframe.defaultTimeframeEnd
      ? `\nDefault timeframe: ${timeframe.defaultTimeframeStart} to ${timeframe.defaultTimeframeEnd}`
      : "";

  console.info(`[DQL] Executing query:\n${query}${timeframeLabel}`);
};

export const logDqlQueryResult = (name: string, result: DqlResult) => {
  const serializedRecords = JSON.stringify(result.records) ?? "";

  console.info(`[DQL] ${name} result metrics`, {
    queryId: result.metadata?.grail?.queryId,
    recordCount: result.records.length,
    scannedRecords: result.metadata?.grail?.scannedRecords,
    scannedBytes: result.metadata?.grail?.scannedBytes,
    resultSizeBytes: new TextEncoder().encode(serializedRecords).byteLength,
  });
};
