import { http } from './client';
import type { ProjectRequest, ProjectRequestKind, ProjectRequestStatus } from '../types';

export const requestsApi = {
  // User
  mine: () => http.get<{ requests: ProjectRequest[] }>('/api/requests'),
  create: (kind: ProjectRequestKind, message: string, purpose?: ProjectRequest['purpose']) =>
    http.post<{ request: ProjectRequest }>('/api/requests', { kind, message, purpose }),

  // Admin
  adminList: (status?: 'all' | 'archived' | ProjectRequestStatus, toolId?: string | null) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (toolId) query.set('toolId', toolId);
    return http.get<{ requests: ProjectRequest[] }>(`/api/requests/admin?${query}`);
  },
  setStatus: (id: string, status: ProjectRequestStatus) =>
    http.post<{ request: ProjectRequest }>(`/api/requests/${id}/status`, { status }),
  deliver: (id: string, toolId: string) =>
    http.put<{ request: ProjectRequest }>(`/api/requests/${id}/delivery`, { toolId }),
  reply: (id: string, message: string) =>
    http.post<{ request: ProjectRequest }>(`/api/requests/${id}/reply`, { message }),
  archive: (id: string, archived: boolean) =>
    http.post<{ request: ProjectRequest }>(`/api/requests/${id}/archive`, { archived }),
  relay: (id: string) => http.post<{ ok: true; relayed: number }>(`/api/requests/${id}/relay`),
};
