import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import Home from './pages/Home.jsx';
import Search from './pages/Search.jsx';
import MapPage from './pages/MapPage.jsx';
import PostItem from './pages/PostItem.jsx';
import ItemDetail from './pages/ItemDetail.jsx';
import MyItems from './pages/MyItems.jsx';
import ClaimItem from './pages/ClaimItem.jsx';
import MyClaims from './pages/MyClaims.jsx';
import ItemClaims from './pages/ItemClaims.jsx';
import ClaimDetail from './pages/ClaimDetail.jsx';
import Notifications from './pages/Notifications.jsx';
import Matches from './pages/Matches.jsx';
import { Login, Register, VerifyEmail, ForgotPassword, ResetPassword } from './pages/AuthPages.jsx';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="search" element={<Search />} />
        <Route path="map" element={<MapPage />} />
        <Route path="items/:id" element={<ItemDetail />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="verify-email" element={<VerifyEmail />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />
        <Route element={<ProtectedRoute />}>
          <Route path="report/lost" element={<PostItem type="lost" />} />
          <Route path="report/found" element={<PostItem type="found" />} />
          <Route path="my-items" element={<MyItems />} />
          <Route path="items/:id/claim" element={<ClaimItem />} />
          <Route path="items/:id/claims" element={<ItemClaims />} />
          <Route path="claims" element={<MyClaims />} />
          <Route path="claims/:id" element={<ClaimDetail />} />
          <Route path="matches" element={<Matches />} />
          <Route path="notifications" element={<Notifications />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
