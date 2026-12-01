interface LoadErrorProps {
  message: string;
  onRetry: () => void;
}

export function LoadError({ message, onRetry }: LoadErrorProps) {
  return (
    <div role="alert" className="py-4">
      <p>{message}</p>
      <button type="button" onClick={onRetry} className="mt-2 text-indigo-600 hover:underline">
        Try again
      </button>
    </div>
  );
}
