import { useState } from 'react';
import { Card, ErrorBox, Loading, PageTitle, Pagination, Table, td } from '../components/ui.tsx';
import { fmtDateTime } from '../lib/format.ts';
import { useApi } from '../lib/hooks.ts';
import type { Paged } from '../lib/types.ts';

const ACTION_LABEL: Record<string, string> = {
  SETUP_ADMIN: 'Khởi tạo quản trị',
  IMPORT_COMMIT: 'Cộng voucher từ file',
  IMPORT_DISCARD: 'Hủy bản xem trước',
  IMPORT_ROLLBACK: 'Hoàn tác lô import',
  PLAYER_CREATE: 'Tạo tài khoản khách',
  PLAYER_RESET_PASSWORD: 'Reset mật khẩu khách',
  PLAYER_LOCK: 'Khóa tài khoản khách',
  PLAYER_UNLOCK: 'Mở khóa tài khoản khách',
  PLAYER_ADJUST: 'Điều chỉnh voucher',
  ITEM_CREATE: 'Thêm vật phẩm',
  ITEM_UPDATE: 'Sửa vật phẩm',
  ITEM_IMAGE: 'Đổi ảnh vật phẩm',
  REDEMPTION_FULFILL: 'Giao quà',
  REDEMPTION_REJECT: 'Từ chối đơn',
  SETTINGS_UPDATE: 'Đổi cài đặt',
  STAFF_CREATE: 'Tạo nhân viên',
  STAFF_UPDATE: 'Sửa nhân viên',
  STAFF_RESET_PASSWORD: 'Đặt lại mật khẩu nhân viên',
  STAFF_CHANGE_OWN_PASSWORD: 'Tự đổi mật khẩu',
};

interface AuditRow {
  id: number;
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: number | null;
  details: string | null;
  ip: string | null;
  createdAt: string;
}

export function AdminAudit() {
  const [page, setPage] = useState(1);
  const { data, error, loading } = useApi<Paged<AuditRow> & { pageSize: number }>(`/admin/audit?page=${page}`);
  return (
    <div>
      <PageTitle subtitle="Mọi thao tác quan trọng: ai làm, lúc nào, từ máy nào.">Nhật ký thao tác</PageTitle>
      <Card>
        <ErrorBox error={error} />
        {loading && !data ? (
          <Loading />
        ) : (
          <>
            <Table head={['Thời điểm', 'Người làm', 'Thao tác', 'Đối tượng', 'Chi tiết', 'IP']}>
              {data?.items.map((a) => (
                <tr key={a.id}>
                  <td className={`${td} whitespace-nowrap`}>{fmtDateTime(a.createdAt)}</td>
                  <td className={td}>{a.actorName}</td>
                  <td className={td}>{ACTION_LABEL[a.action] ?? a.action}</td>
                  <td className={td}>{a.targetType ? `${a.targetType} #${a.targetId ?? ''}` : ''}</td>
                  <td className={`${td} max-w-md`}>
                    {a.details && <code className="block truncate text-xs text-slate-600" title={a.details}>{a.details}</code>}
                  </td>
                  <td className={`${td} font-mono text-xs`}>{a.ip}</td>
                </tr>
              ))}
            </Table>
            {data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </div>
  );
}
