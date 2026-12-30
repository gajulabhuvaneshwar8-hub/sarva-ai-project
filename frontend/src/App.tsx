import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext";
import { ThemeProvider } from "./contexts/ThemeContext";
import { PreferencesProvider } from "./contexts/PreferencesContext";
import { ToastProvider } from "./contexts/ToastContext";
import { WorkspaceProvider } from "./contexts/WorkspaceContext";
import { AppLayout } from "./components/layout/AppLayout";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import Chat from "./pages/Chat";
import Documents from "./pages/Documents";
import StudyAssistant from "./pages/StudyAssistant";
import Vision from "./pages/Vision";
import Voice from "./pages/Voice";
import ExamPrep from "./pages/ExamPrep";
import Agriculture from "./pages/Agriculture";
import Weather from "./pages/Weather";
import DataAnalysis from "./pages/DataAnalysis";
import Research from "./pages/Research";
import Astrology from "./pages/Astrology";
import Coding from "./pages/Coding";
import SavedAnswers from "./pages/SavedAnswers";
import Settings from "./pages/Settings";

export default function App() {
  return (
    <ThemeProvider>
      <PreferencesProvider>
        <ToastProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <BrowserRouter>
                <AppLayout>
                  <Routes>
                    {/* Public routes */}
                    <Route path="/" element={<Dashboard />} />
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                    <Route path="/reset-password" element={<ResetPassword />} />

                    {/* Protected workspace routes */}
                    <Route
                      path="/chat"
                      element={
                        <ProtectedRoute>
                          <Chat />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/documents"
                      element={
                        <ProtectedRoute>
                          <Documents />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/vision"
                      element={
                        <ProtectedRoute>
                          <Vision />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/voice"
                      element={
                        <ProtectedRoute>
                          <Voice />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/study"
                      element={
                        <ProtectedRoute>
                          <StudyAssistant />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/exam-prep"
                      element={
                        <ProtectedRoute>
                          <ExamPrep />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/agriculture"
                      element={
                        <ProtectedRoute>
                          <Agriculture />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/weather"
                      element={
                        <ProtectedRoute>
                          <Weather />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/analytics"
                      element={
                        <ProtectedRoute>
                          <DataAnalysis />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/research"
                      element={
                        <ProtectedRoute>
                          <Research />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/astrology"
                      element={
                        <ProtectedRoute>
                          <Astrology />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/coding"
                      element={
                        <ProtectedRoute>
                          <Coding />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/saved"
                      element={
                        <ProtectedRoute>
                          <SavedAnswers />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/settings"
                      element={
                        <ProtectedRoute>
                          <Settings />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </AppLayout>
              </BrowserRouter>
            </WorkspaceProvider>
          </AuthProvider>
        </ToastProvider>
      </PreferencesProvider>
    </ThemeProvider>
  );
}
