import { http } from './client';

export interface ToolGroupData {
  name: string;
  members: string[];
  apps: string[];
}

export type ToolGroup = ToolGroupData & { id: string };

export const groupsApi = {
  list: () => http.get<{ groups: ToolGroup[] }>('/api/groups'),
  save: (data: ToolGroupData, id?: string) => id
    ? http.put<{ group: ToolGroup }>(`/api/groups/${id}`, data)
    : http.post<{ group: ToolGroup }>('/api/groups', data),
  remove: (id: string) => http.del<{ ok: true }>(`/api/groups/${id}`),
  setToolAccess: (id: string, appId: string, enabled: boolean) =>
    http.put<{ ok: true }>(`/api/groups/${id}/tools/${appId}`, { enabled }),
};
