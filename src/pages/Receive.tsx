import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { QRCodeSVG } from "qrcode.react";
import AddressText from "../components/AddressText";
import { PaymentLinkCard, PaymentRequestList, RequestPaymentForm } from "../components/receive";
import type { PrimaryAddress } from "../types/wallet";
import type { CreatedPaymentRequest, PaymentRequest } from "../types/receiving";

/**
 * Receive: the wallet's one address, and payment requests. Creating a
 * request stores it and yields the `shekyl:` link composed from that stored
 * row. The list shows each request's state and can show that same link
 * again. Paying the link does not yet mark the request paid.
 */
export default function Receive() {
  const [address, setAddress] = useState<string>("");
  const [link, setLink] = useState<{ title: string; uri: string } | null>(null);
  const [requestsVersion, setRequestsVersion] = useState(0);

  function onCreated(created: CreatedPaymentRequest) {
    setLink({ title: "Payment link created", uri: created.uri });
    setRequestsVersion((v) => v + 1);
  }

  function onShowLink(request: PaymentRequest) {
    const title = request.label ? `Payment link — ${request.label}` : `Payment link — request ${request.id}`;
    setLink({ title, uri: request.uri });
  }

  useEffect(() => {
    invoke<PrimaryAddress>("get_primary_address")
      .then((r) => setAddress(r.address))
      .catch(() => {});
  }, []);

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <h1 className="text-xl font-bold text-white">Receive SKL</h1>

      <div className="card space-y-5 text-center">
        {/* QR code encodes the full FCMP++ address (~1870 chars, QR version 20+ M) */}
        <div className="mx-auto flex items-center justify-center rounded-xl bg-white p-3">
          {address ? (
            <QRCodeSVG
              value={address}
              size={192}
              level="M"
              marginSize={0}
              bgColor="#ffffff"
              fgColor="#1a1025"
            />
          ) : (
            <div className="flex h-48 w-48 items-center justify-center text-xs text-purple-400">
              No wallet open
            </div>
          )}
        </div>

        <div className="space-y-2">
          <p className="text-xs text-purple-300">Your address</p>

          <div className="rounded-lg bg-purple-800 p-3 text-left">
            {address ? (
              <AddressText address={address} className="text-xs text-gold-400" />
            ) : (
              <span className="text-xs text-gold-400">No wallet open</span>
            )}
          </div>
        </div>
      </div>

      {address && (
        <>
          {link && <PaymentLinkCard uri={link.uri} title={link.title} onDismiss={() => setLink(null)} />}
          <RequestPaymentForm onCreated={onCreated} />
          <PaymentRequestList version={requestsVersion} onShowLink={onShowLink} />
        </>
      )}
    </div>
  );
}
