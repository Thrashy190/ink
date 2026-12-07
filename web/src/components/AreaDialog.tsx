import { Trash } from "@phosphor-icons/react";
import { useState } from "react";
import type { Area } from "../lib/types";
import { ui } from "../lib/ui";
import { AREA_COLORS, createArea, deleteArea, updateArea } from "../stores/planner";
import { ColorPicker, Field, Modal } from "./forms";

/** Creates an area, or renames, recolours or deletes one. */
export function AreaDialog({ area, onClose, used = [] }: { area?: Area; onClose: () => void; used?: string[] }) {
  const [name, setName] = useState(area?.name ?? "");
  const [color, setColor] = useState(area?.color ?? AREA_COLORS.find((c) => !used.includes(c)) ?? AREA_COLORS[0]);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim()) return setError("Give the area a name");
    if (area) {
      const err = await updateArea(area, { name: name.trim(), color });
      if (err) return setError(err);
    } else if (!(await createArea(name.trim(), color))) return;
    onClose();
  };

  return (
    <Modal
      title={area ? "Area" : "New area"}
      onClose={onClose}
      width={380}
      footer={
        <>
          {area && (
            <button
              type="button"
              className={ui.danger}
              onClick={() => {
                if (!confirm(`Delete the area “${area.name}”? Its tasks stay, without an area.`)) return;
                onClose();
                void deleteArea(area);
              }}
            >
              <Trash className="size-4" /> Delete
            </button>
          )}
          <span className="flex-1 text-[13px] text-danger">{error}</span>
          <button type="button" className={ui.primary} onClick={() => void save()}>
            {area ? "Save" : "Add area"}
          </button>
        </>
      }
    >
      <Field label="Name">
        <input
          autoFocus
          className={ui.textField}
          value={name}
          placeholder="Work, Home, University…"
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && void save()}
        />
      </Field>
      <Field label="Colour">
        <ColorPicker colors={AREA_COLORS} value={color} onChange={setColor} />
      </Field>
    </Modal>
  );
}
