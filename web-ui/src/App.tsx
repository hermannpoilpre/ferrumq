import { Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { AppLayout } from "./components/AppLayout";
import { RequireAuth } from "./components/RequireAuth";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ProjectAdminPage } from "./pages/ProjectAdminPage";
import { ProjectDetailPage } from "./pages/ProjectDetailPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { QualityGatesPage } from "./pages/QualityGatesPage";
import { ScanDetailPage } from "./pages/ScanDetailPage";
import {
  ScanCoverageDetailPage,
  ScanIssueDetailPage,
} from "./pages/ScanFindingDetailPage";

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppLayout />}>
            <Route index element={<Navigate to="/projects" replace />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:slug" element={<ProjectDetailPage />} />
            <Route
              path="/projects/:slug/admin"
              element={<ProjectAdminPage />}
            />
            <Route
              path="/projects/:slug/scans/:scanId"
              element={<ScanDetailPage />}
            />
            <Route
              path="/projects/:slug/scans/:scanId/issues/:issueId"
              element={<ScanIssueDetailPage />}
            />
            <Route
              path="/projects/:slug/scans/:scanId/coverage/:coverageId"
              element={<ScanCoverageDetailPage />}
            />
            <Route path="/quality-gates" element={<QualityGatesPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </AuthProvider>
  );
}
