import { Link, useNavigate } from "react-router";
import { Send, Download, Coins, ArrowLeftRight, ShieldCheck } from "lucide-react";
import BalanceCard from "../components/BalanceCard";
import ChainHealthPanel from "../components/ChainHealthPanel";
import ThreeLayerNote from "../components/ThreeLayerNote";
import { useDaemon } from "../context/useDaemon";

export default function Dashboard() {
  const { health, security } = useDaemon();
  const navigate = useNavigate();
  const anonymity = security?.anonymity_set_size ?? null;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-white">Dashboard</h1>

      <BalanceCard />

      {anonymity !== null && anonymity > 0 && (
        <ThreeLayerNote className="block">
          {(noteId) => (
            <button
              onClick={() => void navigate("/settings")}
              aria-describedby={noteId}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-300 transition-colors hover:bg-emerald-500/10"
            >
              <ShieldCheck className="h-3 w-3" />
              3 layers active — {anonymity.toLocaleString()} output anonymity set
            </button>
          )}
        </ThreeLayerNote>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <QuickAction to="/send" icon={Send} label="Send" />
        <QuickAction to="/receive" icon={Download} label="Receive" />
        <QuickAction to="/staking" icon={Coins} label="Staking" />
        <QuickAction to="/transactions" icon={ArrowLeftRight} label="History" />
      </div>

      {health && <ChainHealthPanel compact />}
    </div>
  );
}

function QuickAction({
  to,
  icon: Icon,
  label,
}: {
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
}) {
  return (
    <Link
      to={to}
      className="card flex flex-col items-center gap-2 py-6 text-center transition-colors hover:border-gold-500/50"
    >
      <Icon className="h-6 w-6 text-gold-400" />
      <span className="text-sm font-medium text-purple-200">{label}</span>
    </Link>
  );
}
