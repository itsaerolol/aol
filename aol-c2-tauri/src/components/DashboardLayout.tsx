import { ReactNode } from "react";

interface Props {
  children: ReactNode;
}

export function DashboardLayout({ children }: Props) {
  return (
    <div className="min-h-screen bg-c2-bg font-mono text-gray-300 flex flex-col gap-2 p-2">
      {children}
    </div>
  );
}
