export const exportColumns = {
  workspaces: "id,name,created_by,created_at",
  members: "workspace_id,user_id,role,created_at",
  clients: "id,workspace_id,name,contact,created_at",
  items: "id,workspace_id,client_id,name,sku,unit,reorder_level,created_at",
  movements: "id,workspace_id,item_id,user_id,type,qty,reference,destination,note,created_at,device_time,rider_id,run_id,amount_naira,source_movement_id,corrects_movement_id,cancels_dispatch",
  riders: "id,workspace_id,name,active,created_at",
  dispatch_runs: "id,workspace_id,rider_id,reference,created_at",
  dispatch_run_lines: "id,workspace_id,run_id,movement_id,created_at",
} as const;

export const exportTables = Object.keys(exportColumns) as Array<keyof typeof exportColumns>;
