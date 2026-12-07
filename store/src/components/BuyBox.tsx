"use client";
import { useEffect, useState } from "react";
import { addToCart, track } from "@/lib/client/cart";

interface V {
  id: string;
  name: string;
  price: number;
  image: string | null;
  available: boolean;
}

const fmt = (kop: number) => new Intl.NumberFormat("uk-UA").format(kop / 100) + " ₴";

export function BuyBox({ title, images, variants }: { title: string; images: string[]; variants: V[] }) {
  const firstAvailable = variants.find((v) => v.available) ?? variants[0];
  const [sel, setSel] = useState(firstAvailable.id);
  const [img, setImg] = useState(firstAvailable.image ?? images[0]);
  const [added, setAdded] = useState(false);
  const v = variants.find((x) => x.id === sel)!;
  const gallery = [...new Set([...(v.image ? [v.image] : []), ...images])];

  useEffect(() => {
    track("view_item", { currency: "UAH", value: firstAvailable.price / 100, items: [{ item_name: title }] });
  }, [firstAvailable.price, title]);

  return (
    <>
      <div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="gallery-main" src={img} alt={title} width={800} height={800} fetchPriority="high" />
        {gallery.length > 1 && (
          <div className="thumbs">
            {gallery.map((g) => (
              <button key={g} className={g === img ? "active" : ""} onClick={() => setImg(g)} aria-label="Фото">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={g} alt="" width={64} height={64} loading="lazy" />
              </button>
            ))}
          </div>
        )}
      </div>
      <div id="buy">
        <h1>{title}</h1>
        <div className="price" style={{ fontSize: "1.7rem" }}>{fmt(v.price)}</div>
        {variants.length > 1 && (
          <>
            <div className="small muted" style={{ marginTop: 12 }}>Варіант:</div>
            <div className="variants">
              {variants.map((x) => (
                <button
                  key={x.id}
                  className={`variant ${x.id === sel ? "active" : ""}`}
                  disabled={!x.available}
                  onClick={() => {
                    setSel(x.id);
                    if (x.image) setImg(x.image);
                  }}
                >
                  {x.name}
                </button>
              ))}
            </div>
          </>
        )}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
          <button
            className="btn"
            disabled={!v.available}
            onClick={() => {
              addToCart(v.id);
              track("add_to_cart", { currency: "UAH", value: v.price / 100, items: [{ item_name: title, item_variant: v.name }] });
              setAdded(true);
            }}
          >
            {v.available ? "Додати в кошик" : "Немає в наявності"}
          </button>
          {added && <a href="/cart" className="btn secondary">Оформити замовлення →</a>}
        </div>
      </div>
    </>
  );
}
