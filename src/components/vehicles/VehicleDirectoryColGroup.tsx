export interface VehicleDirectoryColGroupProps {
  /**
   * When true, omits the trailing "จัดการ" column and redistributes width
   * evenly into the vehicle info & caretaker columns so tables stay balanced.
   */
  hideActions?: boolean;
}

export function VehicleDirectoryColGroup({
  hideActions = false,
}: VehicleDirectoryColGroupProps) {
  if (hideActions) {
    return (
      <colgroup>
        <col className="w-[48px]" />
        <col className="w-[44%]" />
        <col className="w-[27%]" />
        <col className="w-[14%]" />
        <col className="w-[15%]" />
      </colgroup>
    );
  }

  return (
    <colgroup>
      <col className="w-[48px]" />
      <col className="w-[36%]" />
      <col className="w-[22%]" />
      <col className="w-[14%]" />
      <col className="w-[15%]" />
      <col className="w-[148px]" />
    </colgroup>
  );
}
